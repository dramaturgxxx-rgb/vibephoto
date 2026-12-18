# VibePhoto
AI Photo Generator and Telegram Mini App.


## Telegram Mini App sign-in token on Bothost

Bothost may expose `TELEGRAM_BOT_TOKEN` as a read-only system variable that belongs to the Telegram bot assigned to that service. The VibePhoto API service can be attached to a different bot from the public Studio bot.

On the **VibePhoto API** service, add a separate user-defined environment variable:

- Key: `VIBEPHOTO_LOGIN_BOT_TOKEN`
- Value: the token for `@VibePhotoStudioBot` (the same token used by the **VibePhoto Telegram Bot** service)

Do not try to edit the read-only `TELEGRAM_BOT_TOKEN` system variable. The API now prioritizes `VIBEPHOTO_LOGIN_BOT_TOKEN` for Telegram Mini App signature validation, account sessions, and bot-to-gallery authorization. The bot service continues to use its own `TELEGRAM_BOT_TOKEN`.

After adding the custom variable, redeploy **VibePhoto API** and check `/api/health` for `telegramAuthTokenSource: "custom"`. Then check `/api/health/telegram-token`; the username must be `VibePhotoStudioBot`.

## Telegram account and shared gallery

The Telegram Mini App authenticates users using Telegram's signed `initData`. The API verifies the signature with the bot token and issues a time-limited VibePhoto session. The browser never supplies a trusted Telegram user ID by itself.

For the shared account and gallery to work:

1. In BotHost, open the **VibePhoto API** service and add `TELEGRAM_BOT_TOKEN` with the exact same bot token already configured in **VibePhoto Telegram Bot**.
2. Keep that token in the Telegram bot service as well. Do not put it in Cloudflare or frontend code.
3. Deploy the API service, the Telegram bot service, and the Cloudflare Pages/Workers site from the latest `main` branch.
4. Open the Mini App from the bot. In **Profile**, the Telegram account should show as connected.

Existing website jobs stored under the browser's anonymous gallery ID are moved to the Telegram account at the first successful Telegram sign-in from that browser. New website generations and new Telegram bot generations are then saved under the same Telegram account. Bot images are copied to the API service so they can be shown in the website gallery.

The API's `/api/health` response includes `telegramAuthEnabled: true` when the required bot token is configured on the API service. If it is false, Telegram sign-in and bot-to-gallery synchronization cannot work yet.

Optional environment variables:

- `VIBEPHOTO_API_URL` — shared API URL used by the bot; defaults to the current BotHost API URL.
- `PUBLIC_API_URL` — public API URL used to construct links to saved Telegram gallery images; defaults to the current BotHost API URL.
- `VIBEPHOTO_STUDIO_URL` — public Mini App URL used by the Telegram bot.

## Telegram Stars billing

The repository contains the shared credit ledger and Telegram Stars payment flow:

- `server/billing.js` stores account balances, free-generation usage, reservations, orders, and payment-charge IDs in `data/billing.json`.
- `server/index.js` creates Stars invoice links, validates pre-checkout queries, confirms successful payments, and reserves/returns generation credits.
- `bot/index.js` handles Telegram `pre_checkout_query` and `successful_payment` updates, and provides `/buy`, `/balance`, `/terms`, and `/paysupport`.
- `src/App.jsx` opens the Telegram Stars invoice from VibePhoto Studio and refreshes the shared balance after payment.

### Current package defaults

These are the current values in `server/index.js`; review the prices before turning on real payments:

| Package | Credits | Price |
| --- | ---: | ---: |
| Starter | 5 | 50 Stars |
| Popular | 15 | 120 Stars |
| Best value | 40 | 280 Stars |

One successful image generation consumes one credit, whether it was started in the Telegram chat or in Studio. Every Telegram account gets one free generation shared by both entry points. Failed generations return the reserved credit. The owner account has unlimited access when its Telegram user ID is configured.

### Configure BothHost before enabling sales

1. Deploy the current `main` branch to **VibePhoto API**, **VibePhoto Telegram Bot**, and the Cloudflare Studio.
2. In the VibePhoto bot chat, send `/myid` from the account that should receive unlimited owner access. Copy the returned ID; do not put it into frontend code or a public repository.
3. In **BothHost → VibePhoto API → Environment**, set:
   - `VIBEPHOTO_OWNER_TELEGRAM_ID` = the owner Telegram user ID
   - `VIBEPHOTO_BILLING_ENABLED` = `true`
   - `VIBEPHOTO_PAYMENTS_ENABLED` = `true`
4. In **BothHost → VibePhoto Telegram Bot → Environment**, set the same `VIBEPHOTO_OWNER_TELEGRAM_ID`. This lets `/paysupport` route payment requests to the owner.
5. Redeploy both BothHost services. Keep the bot's `TELEGRAM_BOT_TOKEN` and the API's Studio login token matched as described above.

**Important:** Enable `VIBEPHOTO_BILLING_ENABLED` and `VIBEPHOTO_PAYMENTS_ENABLED` together on the API. Enabling credit enforcement while checkout is disabled would let a user spend the free generation but prevent them from buying more credits.

### Verify before announcing sales

- Open Studio from the Telegram bot, check the account balance and confirm the owner account displays unlimited access.
- Use a separate Telegram account to check that one free generation is shared between chat and Studio.
- Accept the Terms of Use in Studio and create a small Stars purchase; confirm that credits appear only after Telegram sends `successful_payment`.
- Verify that a failed generation returns its reserved credit and that `/paysupport` reaches the configured owner.
- Back up `data/billing.json` on the API service. It contains the credit ledger and payment records; do not delete it during redeploys.

Digital purchases inside Telegram must use Telegram Stars (`XTR`). The implementation confirms payments only after Telegram's `successful_payment` update and stores Telegram's payment charge ID for support and refunds. See [Telegram's official Stars payment guide](https://core.telegram.org/bots/payments-stars).

## Local development

1. Install dependencies: `npm.cmd install`.
2. Copy `.env.example` to `.env`.
3. Configure `POLZA_API_KEY`; for local Telegram Mini App authentication, also configure `TELEGRAM_BOT_TOKEN`.
4. Start the API: `npm.cmd run server`.
5. Start Vite in another terminal: `npm.cmd run dev`.

The production site uses the public BotHost API; local Vite development proxies `/api` to `http://localhost:3001`.
