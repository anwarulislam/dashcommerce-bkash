const name = "@anwarulislam/dashcommerce-bkash";
const repo = "https://github.com/anwarulislam/dashcommerce-bkash";
const section = (text) => ({ type: "section", text });
const header = (text) => ({ type: "header", text });
const code = (code, language = "bash") => ({ type: "code", language, code });
const link = (label, url, appearance = "secondary") => ({
  type: "link",
  label,
  target: { kind: "external", url },
  appearance,
});
export function guide() {
  return {
    blocks: [
      header("Automatic bKash payments"),
      {
        type: "banner",
        title: "Setup guide only",
        description:
          "Install the native provider in your Worker to accept payments. This page has no access to orders or merchant credentials.",
      },
      section(
        "Customers approve the full order total on bKash. DashCommerce verifies the payment before creating a paid order. No manual transaction ID is needed."
      ),
      {
        type: "actions",
        elements: [
          link("Installation guide", repo + "#installation", "primary"),
          link("npm package", "https://www.npmjs.com/package/" + name),
          link("GitHub", repo),
        ],
      },
      header("1. Install the provider"),
      section(
        "Use native DashCommerce 0.12.2 with BDT, hosted checkout and the standard order summary. Apply the D1 schema to your sandbox environment."
      ),
      code("npm install " + name + "@0.1.0"),
      code(
        "npx wrangler d1 execute DB --remote --file=node_modules/" +
          name +
          "/schema.sql"
      ),
      header("2. Connect the Worker"),
      section(
        "Follow the installation guide to register the payment provider and route /api/bkash/return/ to handleCallback. Set BKASH_MODE to sandbox and BKASH_ORIGIN to the HTTPS shop origin without a trailing slash."
      ),
      code(
        ["APP_KEY", "APP_SECRET", "USERNAME", "PASSWORD"]
          .map((key) => "npx wrangler secret put BKASH_" + key)
          .join("\n")
      ),
      header("3. Test a payment"),
      section(
        "Deploy and select bKash in DashCommerce payment settings. Enter sandbox for the mode and check the connection. Test payment, cancellation and an interrupted return. Confirm the exact total and a single paid order."
      ),
      {
        type: "banner",
        title: "Before going live",
        description:
          "Use separate production credentials and D1. Confirm merchant approval and reconcile uncertain payments with bKash before retrying. Full one-time payments only.",
      },
      {
        type: "actions",
        elements: [
          link("Operations guide", repo + "#verification-and-operations"),
          link("Report an issue", repo + "/issues"),
        ],
      },
    ],
  };
}
