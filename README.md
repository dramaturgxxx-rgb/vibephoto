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

## Local development

1. Install dependencies: `npm.cmd install`.
2. Copy `.env.example` to `.env`.
3. Configure `POLZA_API_KEY`; for local Telegram Mini App authentication, also configure `TELEGRAM_BOT_TOKEN`.
4. Start the API: `npm.cmd run server`.
5. Start Vite in another terminal: `npm.cmd run dev`.

The production site uses the public BotHost API; local Vite development proxies `/api` to `http://localhost:3001`.
