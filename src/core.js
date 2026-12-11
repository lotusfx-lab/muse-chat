// Core chat logic — shared by the web server, the CLI and the Telegram adapter.
// Nothing in here knows about HTTP, terminals or browsers: that is what makes
// Muse Chat platform-agnostic. A "provider" is any object with a
// `streamChat(messages)` async generator (see providers.js).

export const DEFAULT_SYSTEM_PROMPT =
  "You are Muse, a helpful, concise and friendly AI assistant. " +
  "Answer clearly. Use short paragraphs and lists when helpful. " +
  "If you are unsure about something, say so instead of guessing.";

export const ROLES = ["system", "user", "assistant"];
export const MAX_MESSAGES = 100;
export const MAX_CONTENT_LENGTH = 32_000;

export function validateMessages(messages) {
  if (!Array.isArray(messages)) {
    throw new TypeError("messages must be an array");
  }
  if (messages.length === 0) {
    throw new TypeError("messages must not be empty");
  }
  if (messages.length > MAX_MESSAGES) {
    throw new TypeError(`too many messages (max ${MAX_MESSAGES})`);
  }
  return messages.map((message, index) => {
    if (!message || typeof message !== "object") {
      throw new TypeError(`messages[${index}] must be an object`);
    }
    const role = message.role ?? "user";
    if (!ROLES.includes(role)) {
      throw new TypeError(`messages[${index}].role must be one of: ${ROLES.join(", ")}`);
    }
    const content = typeof message.content === "string" ? message.content : "";
    if (!content.trim()) {
      throw new TypeError(`messages[${index}].content must be a non-empty string`);
    }
    if (content.length > MAX_CONTENT_LENGTH) {
      throw new TypeError(`messages[${index}].content is too long (max ${MAX_CONTENT_LENGTH} characters)`);
    }
    return { role, content };
  });
}

/**
 * Build the message list sent to a provider: the system prompt first
 * (unless the history already starts with one), then the conversation.
 */
export function buildMessages(history, systemPrompt = DEFAULT_SYSTEM_PROMPT) {
  const messages = validateMessages(history).filter((m) => m.role !== "system");
  const system = (systemPrompt || "").trim();
  return system ? [{ role: "system", content: system }, ...messages] : messages;
}

/** Stream a reply from a provider, yielding text chunks. */
export async function* streamChat(provider, history, options = {}) {
  if (!provider || typeof provider.streamChat !== "function") {
    throw new TypeError("provider must implement streamChat(messages)");
  }
  const messages = buildMessages(history, options.systemPrompt);
  yield* provider.streamChat(messages, options.signal);
}

/** Collect a full reply from a provider. */
export async function chat(provider, history, options = {}) {
  let content = "";
  for await (const chunk of streamChat(provider, history, options)) {
    content += chunk;
  }
  return {
    content: content.trim(),
    provider: provider.name ?? "unknown",
    model: provider.model ?? null,
  };
}

/** Small helper used by every front-end (web, CLI, Telegram). */
export function lastUserText(history) {
  for (let i = history.length - 1; i >= 0; i -= 1) {
    if (history[i]?.role === "user") return history[i].content;
  }
  return "";
}

/** Render a conversation as Markdown (used for export). */
export function conversationToMarkdown(history, { title = "Muse Chat export", date = new Date() } = {}) {
  const lines = [`# ${title}`, "", `_Exported ${date.toISOString()}_`, ""];
  for (const message of history) {
    const who = message.role === "assistant" ? "**Muse:**" : message.role === "system" ? "**System:**" : "**You:**";
    lines.push(who, "", message.content, "");
  }
  return lines.join("\n");
}
