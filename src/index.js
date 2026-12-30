const required = (value) =>
  typeof value === "string" && value.trim() && value.length <= 2048;
function check(ok) {
  if (!ok) throw new Error("Invalid bKash configuration or payment data");
}
function configure(env, mode) {
  check(["sandbox", "live"].includes(mode) && env.BKASH_MODE === mode);
  check(
    [
      env.BKASH_USERNAME,
      env.BKASH_PASSWORD,
      env.BKASH_APP_KEY,
      env.BKASH_APP_SECRET,
    ].every(required)
  );
  const u = new URL(env.BKASH_ORIGIN);
  check(u.protocol === "https:" && u.origin === env.BKASH_ORIGIN);
  return env;
}
async function connect(env) {
  const base =
    "https://tokenized." +
    (env.BKASH_MODE === "live" ? "pay" : "sandbox") +
    ".bka.sh/v1.2.0-beta/tokenized/checkout/";
  async function post(path, body, headers) {
    try {
      const res = await fetch(base + path, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(15000),
        headers: {
          ...headers,
          accept: "application/json",
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
      });
      check(res.ok);
      const json = await res.json();
      check(json && (!("statusCode" in json) || json.statusCode === "0000"));
      return json;
    } catch {
      throw new Error("bKash request unsuccessful: " + path);
    }
  }
  const token = await post(
    "token/grant",
    { app_key: env.BKASH_APP_KEY, app_secret: env.BKASH_APP_SECRET },
    { username: env.BKASH_USERNAME, password: env.BKASH_PASSWORD }
  );
  check(required(token.id_token));
  return (path, body) =>
    post(path, body, {
      authorization: token.id_token,
      "x-app-key": env.BKASH_APP_KEY,
    });
}
function format(amount, currency) {
  check(
    Number.isSafeInteger(amount) &&
      amount > 0 &&
      currency.toUpperCase() === "BDT"
  );
  return Math.floor(amount / 100) + "." + String(amount % 100).padStart(2, "0");
}
function local(env, url) {
  const u = new URL(url);
  check(u.origin === env.BKASH_ORIGIN && !u.username && !u.password);
  return u.href;
}
function hosted(url) {
  const u = new URL(url);
  check(
    u.protocol === "https:" &&
      !u.username &&
      !u.password &&
      !u.port &&
      /(^|\.)(bka\.sh|bkash\.com)$/.test(u.hostname)
  );
  return u.href;
}
const id = () => crypto.randomUUID().replaceAll("-", "");
const lookup = (env, payment) =>
  env.DB.prepare("SELECT * FROM dc_bkash WHERE payment=? AND mode=?")
    .bind(payment, env.BKASH_MODE)
    .first();

// Only a server response for this exact checkout can create a receipt.
async function receipt(env, row, data) {
  check(
    data.statusCode === "0000" &&
      data.transactionStatus === "Completed" &&
      data.paymentID === row.payment
  );
  check(
    data.currency === "BDT" &&
      data.merchantInvoiceNumber === row.invoice &&
      required(data.trxID)
  );
  const match = /^(\d{1,14})(?:\.(\d{1,2}))?$/.exec(String(data.amount));
  check(
    match &&
      Number(match[1]) * 100 + Number((match[2] || "").padEnd(2, "0")) ===
        row.amount
  );
  await env.DB.prepare(
    "UPDATE dc_bkash SET trx=? WHERE payment=? AND trx IS NULL"
  )
    .bind(data.trxID, row.payment)
    .run();
  const saved = await lookup(env, row.payment);
  check(saved.trx === data.trxID);
  return saved;
}
async function reconcile(env, row, call) {
  return receipt(
    env,
    row,
    await call("payment/status", { paymentID: row.payment })
  );
}
export function createBkashProvider(config) {
  return {
    id: "bkash",
    label: "bKash",
    brandColour: "#D12053",
    description: "Pay in BDT on the secure bKash payment page.",
    capabilities: {
      coupons: true,
      connect: false,
      subscriptions: false,
      splits: false,
    },
    checkoutStyles: ["hosted"],
    collectsCustomerDetails: false,
    credentialFields: {
      secretKey: {
        label: "bKash mode",
        help: "Enter sandbox or live to match BKASH_MODE. Merchant credentials stay in Worker secrets.",
      },
    },
    supportsCurrency: (currency) => currency.toUpperCase() === "BDT",
    formatAmount: (amount, currency) => "BDT " + format(amount, currency),
    async checkConnection(ctx, { secretKey }) {
      try {
        const env = configure(config(), secretKey);
        await connect(env);
        await env.DB.prepare("SELECT payment FROM dc_bkash WHERE payment=?")
          .bind("")
          .first();
        return {
          ok: true,
          mode: secretKey === "live" ? "live" : "test",
          message: "bKash connected in " + secretKey + " mode.",
        };
      } catch {
        return {
          ok: false,
          message: "Check bKash mode, Worker secrets, origin and D1 schema.",
        };
      }
    },
    async initCheckout(ctx, input, { secretKey }) {
      const env = configure(config(), secretKey);
      check(
        (!input.mode || input.mode === "payment") &&
          !input.allocations?.length &&
          !input.transferData &&
          required(input.orderDraftId)
      );
      const amount = format(input.amount, input.currency);
      const nonce = id(),
        invoice = "DC" + id().slice(0, 18);
      const cancel = local(env, input.cancelUrl);
      local(env, input.successUrl);
      const call = await connect(env);
      const data = await call("create", {
        mode: "0011",
        payerReference: invoice,
        callbackURL: env.BKASH_ORIGIN + "/api/bkash/return/" + nonce,
        amount,
        currency: "BDT",
        intent: "sale",
        merchantInvoiceNumber: invoice,
      });
      check(data.statusCode === "0000" && required(data.paymentID));
      const redirectUrl = hosted(data.bkashURL);
      const success = local(
        env,
        input.successUrl.replace(
          "{CHECKOUT_SESSION_ID}",
          encodeURIComponent(data.paymentID)
        )
      );
      await env.DB.prepare(
        "INSERT INTO dc_bkash(payment,nonce,invoice,draft,amount,mode,success,cancel,created) VALUES(?,?,?,?,?,?,?,?,?)"
      )
        .bind(
          data.paymentID,
          nonce,
          invoice,
          input.orderDraftId,
          input.amount,
          secretKey,
          success,
          cancel,
          Date.now()
        )
        .run();
      return {
        kind: "redirect",
        redirectUrl,
        checkoutReference: data.paymentID,
      };
    },
    async getPaymentStatus(ctx, reference, { secretKey }) {
      const env = configure(config(), secretKey);
      let row = await lookup(env, reference);
      if (!row) return { status: "failed" };
      if (!row.trx && row.claimed) {
        try {
          row = await reconcile(env, row, await connect(env));
        } catch {}
      }
      return row.trx
        ? {
            status: "succeeded",
            paymentReference: row.trx,
            checkoutReference: row.payment,
            amount: row.amount,
            currency: "BDT",
          }
        : { status: "pending" };
    },
    async verifyWebhook() {
      return { ok: false, reason: "Use the bKash browser return route" };
    },
    parseWebhookEvent() {
      return { type: "unhandled", providerEventType: "unsupported", raw: null };
    },
    async refund() {
      throw new Error(
        "Refund through the merchant portal and reconcile manually"
      );
    },
  };
}
function go(location) {
  return new Response(null, {
    status: 303,
    headers: {
      location,
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
    },
  });
}
export async function handleCallback(request, env) {
  const u = new URL(request.url),
    q = u.searchParams;
  const invalid = () =>
    new Response("Invalid bKash return", {
      status: 400,
      headers: { "cache-control": "no-store" },
    });
  if (
    request.method !== "GET" ||
    u.origin !== env.BKASH_ORIGIN ||
    q.getAll("paymentID").length !== 1 ||
    q.getAll("status").length !== 1
  )
    return invalid();
  const row = await lookup(env, q.get("paymentID"));
  if (!row || u.pathname !== "/api/bkash/return/" + row.nonce) return invalid();
  if (row.trx) return go(local(env, row.success));
  if (["failure", "cancel", "failed"].includes(q.get("status")))
    return go(local(env, row.cancel));
  if (q.get("status") !== "success") return invalid();
  try {
    const call = await connect(configure(env, row.mode));
    // Claim atomically before execute. After an ambiguous network failure, only query.
    const claimed = await env.DB.prepare(
      "UPDATE dc_bkash SET claimed=? WHERE payment=? AND claimed IS NULL AND trx IS NULL RETURNING payment"
    )
      .bind(Date.now(), row.payment)
      .first();
    if (claimed) {
      try {
        await receipt(
          env,
          row,
          await call("execute", { paymentID: row.payment })
        );
      } catch {
        await reconcile(env, row, call);
      }
    } else await reconcile(env, row, call);
    return go(local(env, row.success));
  } catch {
    return new Response(
      "Payment unconfirmed. Refresh this page to check again. Do not pay twice. Contact the shop if debited.",
      {
        status: 503,
        headers: {
          "cache-control": "no-store",
          "referrer-policy": "no-referrer",
        },
      }
    );
  }
}
