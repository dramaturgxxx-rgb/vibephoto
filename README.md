# vibephoto
AI Photo Generator — Telegram Mini App


## Polza AI local image-generation setup

1. Install dependencies once: `npm.cmd install`
2. Copy `.env.example` to a new file named `.env` in the project root.
3. Put your Polza API key in `.env` as the value of `POLZA_API_KEY`. Never commit `.env` or send the key in chat.
4. Open one PowerShell window in the project folder and run: `npm.cmd run server`
5. Open a second PowerShell window in the same folder and run: `npm.cmd run dev`
6. Open the Vite address shown in the second window.

The API server reads the template catalog on the server, builds the generation prompt there, sends the uploaded photo as a reference to Polza AI, waits for the image task, and returns the resulting temporary image URL. Polza-hosted result URLs may expire according to the provider's retention policy. The generated images are currently kept in the Mini App's in-memory gallery only; persistent user accounts, storage, billing, Telegram authentication, and Stars payments are not included in this starter.


## Polza model configuration

The default image model is `openai/gpt-image-2.5-flare`. The starter sends a portrait `3:4` aspect ratio and `1K` image resolution, which are listed as supported parameters for this model in Polza's model catalog. The selected template preview is sent as a visual reference alongside the user's uploaded photo. The preview is a style reference; the uploaded photo is the identity reference.
