# Automatic bKash payments for DashCommerce

An independent hosted payment provider for native DashCommerce 0.12.2 on EmDash and Cloudflare Workers with D1. It follows the [bKash WooCommerce integration](https://github.com/bKash-developer/bKash-for-woocommerce) for tokenized checkout without an agreement (0011, sale, v1.2.0-beta). Customers authorize on bKash. Your storefront never asks for their PIN, OTP, sender number or transaction ID.

**Sandbox first.** Automated tests use simulated responses and the DashCommerce verifier. This release has no merchant sandbox or production certification. Confirm the API version, callback host, network access and account permissions with bKash before use.

## Installation

Use a BDT shop with the DashCommerce hosted checkout, customer details collected before redirect and the standard thank-you page with OrderSummary. Custom checkout forms must initiate a DashCommerce hosted draft. Installing this provider alone does not change a manual checkout.

```sh
npm install @anwarulislam/dashcommerce-bkash@0.1.0
npx wrangler d1 execute DB --remote --file=node_modules/@anwarulislam/dashcommerce-bkash/schema.sql
```

Use the correct D1 binding for the target environment. Register at server startup. The override option handles repeated Astro initialization. Reserve the provider ID bkash for this integration. For the standard Worker entry the following example preserves scheduled events. Merge the route into any existing fetch handler. Allow the GET return path through your access controls and disable caching there.

```ts
import worker from "@emdash-cms/cloudflare/worker"
export { PluginBridge } from "@emdash-cms/cloudflare/worker"
import { env } from "cloudflare:workers"
import { registerPaymentProvider } from "@dashcommerce/core/payment-provider"
import { createBkashProvider, handleCallback, type Config } from "@anwarulislam/dashcommerce-bkash"

registerPaymentProvider(createBkashProvider(() => env as unknown as Config), { override: true })

export default {
  ...worker,
  async fetch(request: Request, bindings: any, ctx: any) {
    if (new URL(request.url).pathname.startsWith("/api/bkash/return/")) {
      return handleCallback(request, bindings)
    }
    return worker.fetch(request, bindings, ctx)
  }
}
```

Set Worker variables BKASH_MODE to `sandbox` and BKASH_ORIGIN to the canonical HTTPS site origin without a trailing slash, e.g. `https://shop.example`. The DashCommerce site URL must match. Set four server secrets using the target Worker's secret prompts.

```sh
npx wrangler secret put BKASH_APP_KEY
npx wrangler secret put BKASH_APP_SECRET
npx wrangler secret put BKASH_USERNAME
npx wrangler secret put BKASH_PASSWORD
```

Deploy, select bKash under DashCommerce payment settings and enter the literal value `sandbox` in the bKash mode (secret key) field. Leave webhook secret empty. Use Check connection to test token grant and D1 access. The dynamic callback URL is sent in each create request. This integration has no incoming payment webhook.

## Verification and operations

Test a BDT order including delivery and discounts. Confirm a single matching transaction in the merchant portal and a single paid order in DashCommerce. Test cancel, failure, interrupted return and refreshing the page. Before accepting money, repeat merchant acceptance tests with approved credentials. Use separate databases and secrets for sandbox and production. Production requires `live` in both mode settings.

The server stores a unique invoice, payment ID, callback nonce, draft, amount in poisha and return destinations before redirect. A successful browser return claims execution once. Only a completed server response with matching identifiers, currency, amount and a unique transaction ID is accepted. An ambiguous execution uses payment/status. DashCommerce checks the stored receipt against the draft when polling the thank-you page.

If the browser closes before returning or settlement is interrupted, check the portal and the dc_bkash row by draft or invoice before collecting again or fulfilling. Refresh an unconfirmed return to query again. A claimed payment is never automatically executed twice. Reconcile unresolved cases manually. Limit access to D1, redact callback URLs from logs and retain records according to your payment reconciliation policy.

Full one-time BDT orders only. Refunds are handled separately in the merchant portal. No saved agreements, subscriptions, split payments, shipping deposits, unattended webhook settlement or automatic refunds.

## Development

Use Node 24 with DashCommerce installed and run `npm test`. The [EmDash companion](registry-setup) provides a permissionless installation page. The native package contains the payment code.

MIT. Independent project, unaffiliated with bKash.
