// Muse Chat web UI — vanilla JS, no build step, no dependencies.
// Works standalone on any static host (e.g. GitHub Pages): in "demo" and
// "direct API" modes it never touches a Muse Chat server.

const DEFAULT_SYSTEM_PROMPT =
  "You are Muse, a helpful, concise and friendly AI assistant. " +
  "Answer clearly. Use short paragraphs and lists when helpful. " +
  "If you are unsure about something, say so instead of guessing.";

// One-click provider presets for Direct (bring-your-own-key) mode.
const PRESETS = {
  openrouter: { baseUrl: "https://openrouter.ai/api/v1", model: "meta/muse-ember-1.1:free" },
  openai: { baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" },
  groq: { baseUrl: "https://api.groq.com/openai/v1", model: "llama-3.1-8b-instant" },
  ollama: { baseUrl: "http://localhost:11434/v1", model: "llama3.1" },
};

const SETTINGS_KEY = "muse-chat-settings";
const HISTORY_KEY = "muse-chat-history";
const THEME_KEY = "muse-chat-theme";

const $ = (id) => document.getElementById(id);
const els = {
  log: $("chatLog"),
  empty: $("emptyState"),
  input: $("input"),
  composer: $("composer"),
  send: $("sendBtn"),
  status: $("statusLine"),
  settingsPanel: $("settingsPanel"),
  mode: $("modeSelect"),
  preset: $("presetSelect"),
  baseUrl: $("baseUrlInput"),
  apiKey: $("apiKeyInput"),
  model: $("modelInput"),
  system: $("systemInput"),
};

const settings = Object.assign(
  {
    mode: "auto", // auto | server | direct | demo
    preset: "custom",
    baseUrl: "https://api.openai.com/v1",
    apiKey: "",
    model: "gpt-4o-mini",
    systemPrompt: DEFAULT_SYSTEM_PROMPT,
  },
  JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}")
);
let messages = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
let serverAvailable = null; // null = unknown, true/false after /api/health probe
let generating = false;
let abortController = null;

if (localStorage.getItem(THEME_KEY) === "light") document.body.classList.add("light");

// ---------- rendering ----------

function escapeHtml(text) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** Small, safe Markdown subset: code fences, inline code, bold/italic, links, lists. */
export function renderMarkdown(text) {
  const segments = String(text).split(/```(?:\w*)?\n?([\s\S]*?)```/g);
  return segments
    .map((segment, i) => (i % 2 === 1 ? `<pre><code>${escapeHtml(segment.replace(/\n$/, ""))}</code></pre>` : renderTextSegment(segment)))
    .join("");
}

function renderTextSegment(segment) {
  const inline = (line) =>
    escapeHtml(line)
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>")
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');

  const lines = segment.split("\n");
  let html = "";
  let listOpen = false;
  for (const line of lines) {
    const item = line.match(/^\s*[-*]\s+(.*)$/);
    if (item) {
      if (!listOpen) { html += "<ul>"; listOpen = true; }
      html += `<li>${inline(item[1])}</li>`;
      continue;
    }
    if (listOpen) { html += "</ul>"; listOpen = false; }
    const heading = line.match(/^\s{0,3}#{1,6}\s+(.*)$/);
    html += `${html && !html.endsWith("<br>") ? "<br>" : ""}${heading ? `<strong>${inline(heading[1])}</strong>` : inline(line)}<br>`;
  }
  if (listOpen) html += "</ul>";
  return html.replace(/^(<br>)+/, "").replace(/(<br>)+$/, "");
}

function scrollToBottom() {
  els.log.scrollTop = els.log.scrollHeight;
}

function createBubble(role, initialText = "", { isError = false } = {}) {
  els.empty?.remove();
  const row = document.createElement("div");
  row.className = `row ${role}`;
  const wrap = document.createElement("div");
  wrap.className = "bubble-wrap";
  const bubble = document.createElement("div");
  bubble.className = `bubble${isError ? " error" : ""}`;

  const setText = (text) => {
    bubble.innerHTML = text ? renderMarkdown(text) : '<span class="typing"><span></span><span></span><span></span></span>';
    scrollToBottom();
  };
  setText(initialText);

  const copyBtn = document.createElement("button");
  copyBtn.type = "button";
  copyBtn.className = "copy-btn";
  copyBtn.textContent = "Copy";
  copyBtn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(bubble.dataset.raw || initialText);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = bubble.dataset.raw || initialText;
      document.body.append(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    copyBtn.textContent = "Copied ✓";
    setTimeout(() => (copyBtn.textContent = "Copy"), 1500);
  });

  wrap.append(bubble, copyBtn);
  row.append(wrap);
  els.log.append(row);
  scrollToBottom();
  return { setText: (t) => { bubble.dataset.raw = t; setText(t); }, bubble };
}

// ---------- persistence ----------

function persist() {
  localStorage.setItem(HISTORY_KEY, JSON.stringify(messages.slice(-100)));
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

// ---------- providers (browser side) ----------

function demoReply(prompt) {
  // Mirrors the server's MockProvider so Pages demos feel identical.
  const text = prompt.trim();
  const lower = text.toLowerCase();
  if (/^(hi|hello|hey)\b/.test(lower)) {
    return "Hello! I'm Muse, the built-in offline demo assistant. Ask me anything — " +
      "or connect a real AI provider in Settings to chat with a live model.";
  }
  if (lower.includes("help") || lower.includes("what can you do")) {
    return "In demo mode I reply offline with canned answers. I can:\n" +
      "- echo back what you wrote\n" +
      "- tell you about Muse Chat's modes (Demo, Server, Direct API)\n" +
      "- show this help text\n\n" +
      "For real AI answers, add an API key for any OpenAI-compatible service " +
      "(OpenAI, Ollama, OpenRouter, Groq…) in Settings.";
  }
  if (lower.includes("who are you") || lower.includes("your name")) {
    return "I'm Muse, the assistant inside Muse Chat — a platform-agnostic chat app. " +
      "Right now I'm running in offline demo mode, so my answers are canned. " +
      "Give me a real model endpoint and I'll answer for real.";
  }
  if (/^(what|how|why|when|where|who|which)\b/.test(lower) || lower.endsWith("?")) {
    return `That's a great question: "${text}"\n\n` +
      "I'm in offline demo mode, so I can't look this up. Connect a live AI provider " +
      "(Settings → API base URL + key) and ask me again — then I'll give you a real answer.";
  }
  if (text.length <= 280) {
    return `You said: "${text}"\n\n(Demo mode — no live model is connected. Add an API key in Settings for real replies.)`;
  }
  return `Got it — ${text.length} characters received. I'm in offline demo mode, ` +
    "so I can only acknowledge your message. Connect a live AI provider for a real reply.";
}

async function* streamDemo(lastUserText, signal) {
  const reply = demoReply(lastUserText);
  for (const word of reply.split(/(?<=\s)/)) {
    if (signal?.aborted) return;
    yield word;
    await new Promise((r) => setTimeout(r, 14));
  }
}

async function* readSse(response, signal) {
  if (!response.body?.getReader) {
    const json = await response.json();
    const content = json.content ?? json.choices?.[0]?.message?.content ?? "";
    if (content) yield content;
    return;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    if (signal?.aborted) { await reader.cancel().catch(() => {}); return; }
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (payload === "[DONE]") return;
      try {
        const json = JSON.parse(payload);
        if (json.error) throw new Error(typeof json.error === "string" ? json.error : json.error.message || "Provider error");
        const delta = json.delta ?? json.choices?.[0]?.delta?.content ?? json.choices?.[0]?.message?.content;
        if (typeof delta === "string" && delta) yield delta;
      } catch (error) {
        if (error instanceof SyntaxError) continue;
        throw error;
      }
    }
  }
}

function effectiveMode() {
  if (settings.mode === "server" || settings.mode === "direct" || settings.mode === "demo") return settings.mode;
  return serverAvailable ? "server" : "demo"; // auto
}

async function* streamReply(signal) {
  const mode = effectiveMode();
  const history = messages.map(({ role, content }) => ({ role, content }));
  const withSystem = settings.systemPrompt.trim()
    ? [{ role: "system", content: settings.systemPrompt }, ...history.filter((m) => m.role !== "system")]
    : history;

  if (mode === "demo") {
    yield* streamDemo(history.at(-1)?.content ?? "", signal);
    return;
  }
  if (mode === "server") {
    const res = await fetch("api/chat", {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: history, system: settings.systemPrompt, stream: true }),
    });
    if (!res.ok) throw new Error(`Server error (HTTP ${res.status}): ${(await res.text()).slice(0, 200)}`);
    yield* readSse(res, signal);
    return;
  }
  // direct (bring your own key)
  const baseUrl = settings.baseUrl.replace(/\/+$/, "");
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    signal,
    headers: {
      "Content-Type": "application/json",
      ...(settings.apiKey ? { Authorization: `Bearer ${settings.apiKey}` } : {}),
    },
    body: JSON.stringify({ model: settings.model, messages: withSystem, stream: true }),
  });
  if (!res.ok) throw new Error(`AI provider error (HTTP ${res.status}): ${(await res.text()).slice(0, 200)}`);
  yield* readSse(res, signal);
}

// ---------- send flow ----------

async function send(text) {
  const content = text.trim();
  if (!content || generating) return;
  messages.push({ role: "user", content });
  createBubble("user", content);
  persist();
  els.input.value = "";
  autoResize();

  const bubble = createBubble("assistant", "");
  generating = true;
  abortController = new AbortController();
  els.send.textContent = "■";
  els.send.title = "Stop generating";
  els.send.disabled = false;
  setStatus(`Thinking… (${effectiveMode()})`);

  let reply = "";
  let rafPending = false;
  const flush = () => { bubble.setText(reply); rafPending = false; };
  try {
    for await (const chunk of streamReply(abortController.signal)) {
      reply += chunk;
      if (!rafPending) { rafPending = true; requestAnimationFrame(flush); }
    }
    flush();
    const finalText = reply.trim() || "I don't have a reply for that yet.";
    messages.push({ role: "assistant", content: finalText });
    persist();
  } catch (error) {
    if (error.name === "AbortError") {
      if (reply.trim()) {
        messages.push({ role: "assistant", content: reply.trim() });
        persist();
      } else {
        bubble.setText("");
        bubble.bubble.remove();
      }
    } else {
      bubble.setText(`⚠ ${error.message}`);
      bubble.bubble.classList.add("error");
      messages.pop(); // don't keep a failed turn in history
      persist();
    }
  } finally {
    generating = false;
    abortController = null;
    els.send.textContent = "➤";
    els.send.title = "Send (Enter)";
    updateStatus();
    els.input.focus();
  }
}

// ---------- status / mode detection ----------

function setStatus(text) { els.status.textContent = text; }

async function probeServer() {
  try {
    const res = await fetch("api/health", { signal: AbortSignal.timeout(2500) });
    serverAvailable = res.ok;
    if (res.ok) {
      const json = await res.json().catch(() => ({}));
      return json;
    }
  } catch {}
  serverAvailable = false;
  return null;
}

function updateStatus(serverInfo) {
  const mode = effectiveMode();
  const label = { server: "Muse Chat server", direct: `Direct · ${settings.model}`, demo: "Offline demo — add a key in Settings for live chat" }[mode];
  setStatus(serverInfo?.model && mode === "server" ? `${label} · ${serverInfo.model}` : label);
}

// ---------- settings UI ----------

function loadSettingsUI() {
  els.mode.value = settings.mode;
  els.preset.value = settings.preset || "custom";
  els.baseUrl.value = settings.baseUrl;
  els.apiKey.value = settings.apiKey;
  els.model.value = settings.model;
  els.system.value = settings.systemPrompt;
}

$("settingsBtn").addEventListener("click", () => els.settingsPanel.classList.toggle("hidden"));

els.preset.addEventListener("change", () => {
  const preset = PRESETS[els.preset.value];
  if (!preset) return;
  els.baseUrl.value = preset.baseUrl;
  els.model.value = preset.model;
  els.mode.value = "direct";
});
// Hand-editing the endpoint/model means it's no longer exactly a preset.
for (const field of [els.baseUrl, els.model]) {
  field.addEventListener("input", () => { els.preset.value = "custom"; });
}
$("saveSettingsBtn").addEventListener("click", () => {
  settings.mode = els.mode.value;
  settings.preset = els.preset.value;
  settings.baseUrl = els.baseUrl.value.trim() || "https://api.openai.com/v1";
  settings.apiKey = els.apiKey.value.trim();
  settings.model = els.model.value.trim() || "gpt-4o-mini";
  settings.systemPrompt = els.system.value;
  persist();
  els.settingsPanel.classList.add("hidden");
  updateStatus();
});

$("themeBtn").addEventListener("click", () => {
  const light = document.body.classList.toggle("light");
  localStorage.setItem(THEME_KEY, light ? "light" : "dark");
});

$("clearBtn").addEventListener("click", () => {
  if (generating) return;
  messages = [];
  persist();
  location.reload();
});

$("exportBtn").addEventListener("click", () => {
  if (!messages.length) return;
  const lines = ["# Muse Chat export", "", `_Exported ${new Date().toISOString()}_`, ""];
  for (const m of messages) {
    lines.push(m.role === "assistant" ? "**Muse:**" : "**You:**", "", m.content, "");
  }
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/markdown" }));
  link.download = `muse-chat-${new Date().toISOString().slice(0, 10)}.md`;
  link.click();
  URL.revokeObjectURL(link.href);
});

// ---------- composer ----------

function autoResize() {
  els.input.style.height = "auto";
  els.input.style.height = `${Math.min(els.input.scrollHeight, 160)}px`;
}
els.input.addEventListener("input", autoResize);
els.input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    els.composer.requestSubmit();
  }
});
els.composer.addEventListener("submit", (e) => {
  e.preventDefault();
  if (generating) {
    abortController?.abort();
    return;
  }
  send(els.input.value);
});
document.querySelectorAll(".chip").forEach((chip) =>
  chip.addEventListener("click", () => send(chip.textContent))
);

// ---------- boot ----------

loadSettingsUI();
if (messages.length) {
  els.empty?.remove();
  for (const m of messages) createBubble(m.role === "user" ? "user" : "assistant", m.content);
  els.empty?.remove();
}
probeServer().then((info) => updateStatus(info));
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
els.input.focus();
