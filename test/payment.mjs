import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import {
  registerPaymentProvider,
  verifyHostedCheckoutPayment,
} from "@dashcommerce/core/payment-provider";
import { createBkashProvider, handleCallback } from "../src/index.js";
const origin = "https://shop.example";
const input = {
  orderDraftId: "a".repeat(32),
  amount: 25005,
  currency: "bdt",
  successUrl: origin + "/thanks?session_id={CHECKOUT_SESSION_ID}",
  cancelUrl: origin + "/cancel",
};
const creds = { secretKey: "sandbox" };
function fixture(t, changes = {}, fault = "") {
  const sql = new DatabaseSync(":memory:");
  sql.exec(readFileSync("schema.sql", "utf8"));
  t.after(() => sql.close());
  const env = {
    BKASH_MODE: "sandbox",
    BKASH_ORIGIN: origin,
    BKASH_USERNAME: "merchant",
    BKASH_PASSWORD: "dummy",
    BKASH_APP_KEY: "key",
    BKASH_APP_SECRET: "secret",
    DB: {
      prepare(s) {
        const stmt = sql.prepare(s);
        return {
          bind(...args) {
            return {
              first: async () => stmt.get(...args),
              run: async () => stmt.run(...args),
            };
          },
        };
      },
    },
  };
  const provider = createBkashProvider(() => env);
  registerPaymentProvider(provider, { override: true });
  let created;
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.ok(
      url.startsWith(
        "https://tokenized.sandbox.bka.sh/v1.2.0-beta/tokenized/checkout/"
      )
    );
    const path = url.split("/checkout/")[1];
    calls.push(path);
    const body = JSON.parse(options.body);
    if (path === "token/grant") {
      assert.equal(options.headers.password, "dummy");
      assert.equal(body.app_secret, "secret");
      return Response.json({ id_token: "mock" });
    }
    assert.equal(options.headers.authorization, "mock");
    if (path === "create") {
      created = body;
      assert.equal(body.amount, "250.05");
      assert.equal(body.mode, "0011");
      return Response.json({
        statusCode: "0000",
        paymentID: "p1",
        bkashURL:
          fault === "host"
            ? "https://bka.sh.example.org/"
            : "https://sandbox.payment.bkash.com/",
      });
    }
    assert.equal(body.paymentID, "p1");
    if (path === "execute" && fault === "timeout") throw Error();
    assert.ok(["execute", "payment/status"].includes(path));
    return Response.json({
      statusCode: "0000",
      paymentID: "p1",
      amount: "250.05",
      currency: "BDT",
      merchantInvoiceNumber: created.merchantInvoiceNumber,
      trxID: "TX1",
      transactionStatus: "Completed",
      ...changes,
    });
  });
  return {
    provider,
    calls,
    start: (v = {}) => provider.initCheckout({}, { ...input, ...v }, creds),
    callback: (status = "success", id = "p1") =>
      handleCallback(
        new Request(
          created.callbackURL + "?paymentID=" + id + "&status=" + status
        ),
        env
      ),
    verify: (amountMinor = 25005) =>
      verifyHostedCheckoutPayment(
        {
          kv: {
            get: async (key) =>
              key === "settings:bkashSecretKey" ? "sandbox" : null,
          },
        },
        {
          providerId: "bkash",
          draftId: input.orderDraftId,
          amountMinor,
          checkoutReference: "p1",
          currency: "BDT",
        }
      ),
  };
}
test("core verifies only one confirmed receipt across concurrent returns", async (t) => {
  const f = fixture(t);
  assert.equal((await f.start()).checkoutReference, "p1");
  assert.equal((await f.verify()).status, "pending");
  const res = await Promise.all([f.callback(), f.callback()]);
  for (const r of res)
    assert.equal(r.headers.get("location"), origin + "/thanks?session_id=p1");
  assert.equal(f.calls.filter((v) => v === "execute").length, 1);
  const result = await f.verify();
  assert.equal(result.status, "verified");
  assert.equal(result.payment.paymentReference, "TX1");
  assert.equal((await f.verify(25006)).status, "review");
});
test("cancel, failed and forged returns never execute", async (t) => {
  const f = fixture(t);
  await f.start();
  for (const status of ["failure", "cancel"])
    assert.equal(
      (await f.callback(status)).headers.get("location"),
      input.cancelUrl
    );
  assert.equal((await f.callback("success", "other")).status, 400);
  assert.equal((await f.callback("success&status=cancel")).status, 400);
  assert.equal(f.calls.length, 2);
  assert.equal((await f.verify()).status, "pending");
});
for (const [key, value] of Object.entries({
  amount: "250.051",
  currency: "USD",
  paymentID: "other",
  merchantInvoiceNumber: "wrong",
  statusCode: "9999",
  transactionStatus: "Authorized",
  trxID: "",
})) {
  test("reject mismatched " + key, async (t) => {
    const f = fixture(t, { [key]: value });
    await f.start();
    assert.equal((await f.callback()).status, 503);
    assert.equal((await f.verify()).status, "pending");
  });
}
test("query recovers an ambiguous execution", async (t) => {
  const f = fixture(t, {}, "timeout");
  await f.start();
  assert.equal((await f.callback()).status, 303);
  assert.ok(f.calls.includes("payment/status"));
  assert.equal((await f.verify()).status, "verified");
});
test("invalid input and off-site redirects fail closed", async (t) => {
  const f = fixture(t, {}, "host");
  for (const v of [
    { currency: "USD" },
    { amount: 1.2 },
    { mode: "subscription" },
    { cancelUrl: "https://invalid.example" },
  ])
    await assert.rejects(f.start(v));
  await assert.rejects(
    f.provider.initCheckout({}, input, { secretKey: "live" })
  );
  assert.equal(f.calls.length, 0);
  await assert.rejects(f.start());
});
