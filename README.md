# Homestro AI Control API

Node.js/Express API prepared for Railway deployment and later Shopify/OpenAI integration.

## Security

Secrets are read only from Railway environment variables. Do not commit API keys or Shopify access tokens to GitHub.

Required for protected endpoints:
- `HOMESTRO_API_KEY`

Optional integrations:
- `SHOPIFY_STORE_DOMAIN`
- `SHOPIFY_ACCESS_TOKEN`
- `OPENAI_API_KEY`

## Product rules

Defaults come from `homestro-rules.js` and are shared by the API, Product Hunter,
Shopify Sidekick and product import workflow:
- Cost <= EUR 15
- Selling price >= EUR 34.90
- Price/cost ratio >= 3x
- At least 1,000 recorded sales
- Estimated net profit >= EUR 12

These can be overridden with Railway variables.

## Endpoints

- `GET /health` — public health check
- `GET /api/status` — protected configuration status (never returns secret values)
- `POST /api/products/validate` — protected product-rule validation


## SEO content automation

- Daily Homestro Shopify blog article at 08:15 Europe/Berlin using `gpt-4o-mini`.
- Requires `DATABASE_URL` for durable once-per-day locking and product rotation, `OPENAI_API_KEY` for article generation, Shopify Admin API access, and `TELEGRAM_BOT_TOKEN` plus `TELEGRAM_CHAT_ID` for publication confirmation.
- Selects ACTIVE products and excludes rejected / QA-pending tags before publishing to the `news` blog (or the first available blog when `news` is absent).
- Natural-language Telegram requests containing `SEO` and `Artikel` / `článek` generate a 600–800-word German local SEO article for MS Handwerk & Service in Kempten / Allgäu.
