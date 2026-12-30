import type { PaymentProvider } from "@dashcommerce/core/payment-provider";
export interface Config {
  DB: {
    prepare(sql: string): {
      bind(...values: any[]): {
        first(): Promise<unknown>;
        run(): Promise<unknown>;
      };
    };
  };
  BKASH_ORIGIN: string;
  BKASH_MODE: "sandbox" | "live";
  BKASH_APP_KEY: string;
  BKASH_APP_SECRET: string;
  BKASH_USERNAME: string;
  BKASH_PASSWORD: string;
}
export function createBkashProvider(config: () => Config): PaymentProvider;
export function handleCallback(
  request: Request,
  env: Config
): Promise<Response>;
