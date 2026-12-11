// Telegram adapter.
//
// The same core chat engine, exposed to Telegram bots:
//
//   POST /api/telegram   { update_id, message: { chat: { id }, text } }
//
// Set TELEGRAM_BOT_TOKEN on the server and point your bot's webhook at
// https://your-host/api/telegram — replies reuse the configured AI provider.
// `handleTelegramUpdate` is pure (it takes a `send` callback), so it is easy
// to test and to reuse from any other platform's webhook.

const TELEGRAM_LIMIT = 4096;

/** Split a reply into Telegram-sized chunks, preferring line breaks. */
export function chunkText(text, limit = TELEGRAM_LIMIT) {
  const chunks = [];
  let rest = String(text ?? "");
  while (rest.length > limit) {
    let cut = rest.lastIndexOf("\n", limit);
    if (cut < limit * 0.5) cut = rest.lastIndexOf(" ", limit);
    if (cut <= 0) cut = limit;
    chunks.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest.trim()) chunks.push(rest);
  return chunks.length ? chunks : [""];
}

/** Extract { chatId, text } from a Telegram update, or null if not a text message. */
export function parseTelegramUpdate(update) {
  const message = update?.message ?? update?.edited_message;
  const text = typeof message?.text === "string" ? message.text.trim() : "";
  const chatId = message?.chat?.id;
  if (!text || chatId === undefined || chatId === null) return null;
  if (text.startsWith("/")) return { chatId, text, command: text.split(/\s+/)[0].toLowerCase() };
  return { chatId, text };
}

/**
 * Handle one Telegram update.
 * `send(chatId, text)` delivers a message (server supplies the HTTP call).
 * `reply(text, signal)` returns the assistant's reply for the user's text.
 */
export async function handleTelegramUpdate(update, { send, reply }) {
  const parsed = parseTelegramUpdate(update);
  if (!parsed) return { handled: false };

  if (parsed.command === "/start" || parsed.command === "/help") {
    await send(parsed.chatId,
      "Welcome to Muse Chat on Telegram.\n\nJust send me a message and I'll reply. " +
      "Commands: /start /help — /clear forgets this conversation.");
    return { handled: true };
  }
  if (parsed.command === "/clear") {
    await send(parsed.chatId, "Conversation cleared. Ask me anything!");
    return { handled: true, cleared: true };
  }

  try {
    const answer = await reply(parsed.text);
    for (const chunk of chunkText(answer || "I don't have a reply for that yet.")) {
      await send(parsed.chatId, chunk);
    }
  } catch (error) {
    await send(parsed.chatId, `Sorry, something went wrong: ${error.message}`);
  }
  return { handled: true };
}

/** Default `send` implementation: POST to the Telegram Bot API. */
export function createTelegramSender(botToken, fetchImpl = fetch) {
  return async function send(chatId, text) {
    const response = await fetchImpl(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text }),
    });
    if (!response.ok) {
      throw new Error(`Telegram send failed (HTTP ${response.status})`);
    }
  };
}
