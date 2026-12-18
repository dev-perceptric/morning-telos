// Point the Telegram bot at the app: TELEGRAM_BOT_TOKEN=... TELEGRAM_BOT_USERNAME=... TELEGRAM_WEBHOOK_SECRET=...
// WEBHOOK_URL=https://chat.morningtelos.com/api/telegram/inbound node scripts/telegram-setup.mjs
// It calls setWebhook with our secret, for messages only. Safe to run again: Telegram just saves the same address.
// The app image runs it on every deploy that has the keys (deploy/deploy-web.sh setup_telegram). Never prints the token.
import { setWebhook, telegramConfig } from "../src/lib/telegramApi.ts";

const config = telegramConfig(process.env);
const url = (process.env.WEBHOOK_URL ?? "").trim();
if (!config) {
  console.error("Set TELEGRAM_BOT_TOKEN, TELEGRAM_BOT_USERNAME and TELEGRAM_WEBHOOK_SECRET first (see web/.env.example).");
  process.exit(1);
}
if (!url.startsWith("https://")) {
  console.error("Set WEBHOOK_URL to the app's https address of /api/telegram/inbound.");
  process.exit(1);
}
try {
  await setWebhook(config, url);
  console.log(`Telegram bot @${config.username} now sends messages to ${url}.`);
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
}
