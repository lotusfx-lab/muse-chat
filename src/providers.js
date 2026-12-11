// AI providers.
//
// - MockProvider: deterministic, offline. Lets Muse Chat run (and be tested)
//   with no API key and no network. It is the default when no key is set.
// - OpenAICompatibleProvider: talks to any endpoint that implements the
//   OpenAI Chat Completions API — OpenAI itself, Ollama, LM Studio,
//   OpenRouter, Groq, Together, a local llama.cpp server, …

export function normalizeBaseUrl(baseUrl = "https://api.openai.com/v1") {
  return String(baseUrl).replace(/\/+$/, "");
}

/** Parse an SSE stream ("data: {...}\n\n") from an async byte/string source. */
export async function* parseSseDeltas(chunks) {
  let buffer = "";
  for await (const chunk of chunks) {
    buffer += typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk);
    let idx;
    while ((idx = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (payload === "[DONE]") return;
      try {
        const json = JSON.parse(payload);
        const delta = json.choices?.[0]?.delta?.content ?? json.choices?.[0]?.message?.content;
        if (typeof delta === "string" && delta) yield delta;
      } catch {
        // Ignore keep-alive / malformed lines.
      }
    }
  }
}

function mockReply(prompt) {
  const text = prompt.trim();
  const lower = text.toLowerCase();
  if (/^(hi|hello|hey)\b/.test(lower)) {
    return "Hello! I'm Muse, the built-in offline demo assistant. " +
      "Ask me anything — or connect a real AI provider in Settings to chat with a live model.";
  }
  if (lower.includes("help") || lower.includes("what can you do")) {
    return "In demo mode I reply offline with canned answers. I can:\n" +
      "- echo back what you wrote\n" +
      "- tell you about Muse Chat's modes (Demo, Server, Direct API)\n" +
      "- show this help text\n\n" +
      "For real AI answers, add an API key for any OpenAI-compatible service " +
      "(OpenAI, Ollama, OpenRouter, Groq…) in Settings, or set OPENAI_API_KEY on the server.";
  }
  if (lower.includes("who are you") || lower.includes("your name")) {
    return "I'm Muse, the assistant inside Muse Chat — a platform-agnostic chat app. " +
      "Right now I'm running in offline demo mode, so my answers are canned. " +
      "Give me a real model endpoint and I'll answer for real.";
  }
  if (/^(what|how|why|when|where|who|which)\b/.test(lower) || lower.endsWith("?")) {
    return `That's a great question: "${text}"\n\n` +
      "I'm in offline demo mode, so I can't look this up. Connect a live AI provider " +
      "(Settings → API base URL + key, or the OPENAI_API_KEY server env var) and ask me again — " +
      "then I'll give you a real answer.";
  }
  if (text.length <= 280) {
    return `You said: "${text}"\n\n` +
      "(Demo mode — no live model is connected. Add an API key in Settings for real replies.)";
  }
  return `Got it — ${text.length} characters received. I'm in offline demo mode, ` +
    "so I can only acknowledge your message. Connect a live AI provider for a real reply.";
}

export class MockProvider {
  constructor() {
    this.name = "mock";
    this.model = "muse-demo-offline";
  }

  async *streamChat(messages) {
    const prompt = [...messages].reverse().find((m) => m.role === "user")?.content ?? "";
    const reply = mockReply(prompt);
    // Yield a few words at a time so streaming UIs behave the same as live.
    const words = reply.split(/(?<=\s)/);
    for (const word of words) {
      yield word;
    }
  }
}

export class OpenAICompatibleProvider {
  constructor({ baseUrl, apiKey = "", model = "gpt-4o-mini", fetchImpl = fetch } = {}) {
    if (!baseUrl) throw new TypeError("OpenAICompatibleProvider requires a baseUrl");
    this.name = "openai-compatible";
    this.baseUrl = normalizeBaseUrl(baseUrl);
    this.apiKey = apiKey;
    this.model = model;
    this.fetchImpl = fetchImpl;
  }

  async *streamChat(messages, signal) {
    const response = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      signal,
      headers: {
        "Content-Type": "application/json",
        ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}),
      },
      body: JSON.stringify({ model: this.model, messages, stream: true }),
    });

    if (!response.ok) {
      let detail = "";
      try {
        detail = (await response.text()).slice(0, 300);
      } catch {}
      throw new Error(`AI provider error (HTTP ${response.status})${detail ? `: ${detail}` : ""}`);
    }

    const contentType = response.headers?.get?.("content-type") ?? "";
    if (contentType.includes("text/event-stream") && response.body) {
      yield* parseSseDeltas(response.body);
      return;
    }
    // Non-streaming endpoints (some local servers ignore stream:true).
    const json = await response.json();
    const content = json.choices?.[0]?.message?.content ?? "";
    if (content) yield content;
  }
}

/**
 * Pick a provider from config/env.
 * Precedence: explicit `type`, else OpenAI-compatible when a key or a
 * non-default base URL is present, else the offline mock.
 */
export function createProvider({
  type,
  baseUrl,
  apiKey = "",
  model = "gpt-4o-mini",
  fetchImpl,
} = {}) {
  const resolvedType =
    type ??
    (apiKey || (baseUrl && normalizeBaseUrl(baseUrl) !== "https://api.openai.com/v1")
      ? "openai"
      : "mock");
  if (resolvedType === "mock") return new MockProvider();
  if (resolvedType === "openai" || resolvedType === "openai-compatible") {
    return new OpenAICompatibleProvider({ baseUrl: baseUrl || "https://api.openai.com/v1", apiKey, model, fetchImpl });
  }
  throw new TypeError(`unknown provider type: ${resolvedType} (expected "mock" or "openai")`);
}

/** Provider config from environment variables (server / CLI). */
export function providerFromEnv(env = process.env) {
  return createProvider({
    type: env.AI_PROVIDER || undefined,
    baseUrl: env.OPENAI_BASE_URL || env.AI_BASE_URL || undefined,
    apiKey: env.OPENAI_API_KEY || env.AI_API_KEY || "",
    model: env.OPENAI_MODEL || env.AI_MODEL || "gpt-4o-mini",
  });
}
