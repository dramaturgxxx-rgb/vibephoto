# VibePhoto
AI Photo Generator and Telegram Mini App.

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
