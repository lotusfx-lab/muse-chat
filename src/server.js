#!/usr/bin/env node
// Muse Chat server — zero dependencies (Node built-ins only).
//
// Serves the web app in public/ and exposes:
//   GET  /api/health     -> { ok, provider, model, version }
//   GET  /api/config     -> public, key-free config for the web UI
//   POST /api/chat       -> { messages, system?, stream? }  (JSON or SSE)
//   POST /api/telegram   -> Telegram webhook (needs TELEGRAM_BOT_TOKEN)
//
// Run anywhere Node >= 18 runs: laptop, VPS, Termux/Android, Docker, Fly.io,
// Render, Railway, a Raspberry Pi…  `npm start` and you're done.

import { createServer as createHttpServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

import { chat, streamChat, validateMessages, DEFAULT_SYSTEM_PROMPT } from "./core.js";
import { providerFromEnv } from "./providers.js";
import { loadEnvFile } from "./env.js";
import { handleTelegramUpdate, createTelegramSender, parseTelegramUpdate } from "./telegram.js";

const VERSION = "1.0.0";
const MAX_BODY_BYTES = 1_000_000;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      const error = new Error("request body too large");
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  if (!text.trim()) return {};
  return JSON.parse(text); // throws SyntaxError -> 400 in the caller
}

function isAllowedPath(publicDir, urlPath) {
  const resolved = normalize(join(publicDir, urlPath));
  return resolved === publicDir || resolved.startsWith(publicDir + "/");
}

export function createServer({
  provider = providerFromEnv(),
  publicDir = fileURLToPath(new URL("../public", import.meta.url)),
  systemPrompt = process.env.SYSTEM_PROMPT || DEFAULT_SYSTEM_PROMPT,
  corsOrigin = process.env.CORS_ORIGIN || "*",
  telegramToken = process.env.TELEGRAM_BOT_TOKEN || "",
  telegramSecret = process.env.TELEGRAM_WEBHOOK_SECRET || "",
  fetchImpl = fetch,
  telegramSend = telegramToken ? createTelegramSender(telegramToken, fetchImpl) : null,
} = {}) {
  // One lightweight conversation per Telegram chat (last 20 turns).
  const telegramHistory = new Map();

  async function handleChat(req, res) {
    let body;
    try {
      body = await readJsonBody(req);
    } catch (error) {
      return sendJson(res, error.status ?? 400, { error: "invalid JSON body" });
    }

    let history;
    try {
      history = validateMessages(body.messages);
    } catch (error) {
      return sendJson(res, 400, { error: error.message });
    }
    const prompt = typeof body.system === "string" ? body.system : systemPrompt;

    if (body.stream) {
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });
      try {
        for await (const chunk of streamChat(provider, history, { systemPrompt: prompt })) {
          res.write(`data: ${JSON.stringify({ delta: chunk })}\n\n`);
        }
        res.write("data: [DONE]\n\n");
        res.end();
      } catch (error) {
        res.write(`data: ${JSON.stringify({ error: error.message })}\n\n`);
        res.end();
      }
      return;
    }

    try {
      const result = await chat(provider, history, { systemPrompt: prompt });
      return sendJson(res, 200, result);
    } catch (error) {
      return sendJson(res, 502, { error: error.message });
    }
  }

  async function handleTelegram(req, res) {
    if (!telegramToken || !telegramSend) {
      return sendJson(res, 503, { error: "Telegram is not configured (set TELEGRAM_BOT_TOKEN)" });
    }
    if (telegramSecret && req.headers["x-telegram-bot-api-secret-token"] !== telegramSecret) {
      return sendJson(res, 401, { error: "invalid webhook secret" });
    }
    let update;
    try {
      update = await readJsonBody(req);
    } catch {
      return sendJson(res, 400, { error: "invalid JSON body" });
    }
    const parsed = parseTelegramUpdate(update);
    // Always ack fast; Telegram retries on non-200.
    sendJson(res, 200, { ok: true });
    if (!parsed) return;

    const history = telegramHistory.get(parsed.chatId) ?? [];
    const result = await handleTelegramUpdate(update, {
      send: telegramSend,
      reply: async (text) => {
        const next = [...history, { role: "user", content: text }];
        const answer = (await chat(provider, next, { systemPrompt })).content;
        telegramHistory.set(parsed.chatId, [
          ...next,
          { role: "assistant", content: answer },
        ].slice(-40));
        return answer;
      },
    });
    if (result.cleared) telegramHistory.delete(parsed.chatId);
  }

  async function serveStatic(req, res, urlPath) {
    const relative = urlPath === "/" ? "index.html" : urlPath.replace(/^\//, "");
    if (!isAllowedPath(publicDir, relative)) {
      return sendJson(res, 403, { error: "forbidden" });
    }
    try {
      const data = await readFile(join(publicDir, relative));
      res.writeHead(200, {
        "Content-Type": MIME_TYPES[extname(relative)] ?? "application/octet-stream",
        "Cache-Control": relative === "index.html" ? "no-cache" : "public, max-age=3600",
      });
      return res.end(data);
    } catch {
      // SPA fallback: unknown non-API paths get the app shell.
      if (!urlPath.startsWith("/api/") && extname(urlPath) === "") {
        const shell = await readFile(join(publicDir, "index.html"));
        res.writeHead(200, { "Content-Type": MIME_TYPES[".html"] });
        return res.end(shell);
      }
      return sendJson(res, 404, { error: "not found" });
    }
  }

  const server = createHttpServer(async (req, res) => {
    res.setHeader("Access-Control-Allow-Origin", corsOrigin);
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      return res.end();
    }

    const url = new URL(req.url ?? "/", "http://localhost");
    try {
      if (req.method === "GET" && url.pathname === "/api/health") {
        return sendJson(res, 200, {
          ok: true, app: "muse-chat", version: VERSION,
          provider: provider.name, model: provider.model ?? null,
        });
      }
      if (req.method === "GET" && url.pathname === "/api/config") {
        // Public config only — never the API key.
        return sendJson(res, 200, {
          app: "muse-chat", version: VERSION,
          provider: provider.name, model: provider.model ?? null,
          telegram: Boolean(telegramToken),
        });
      }
      if (req.method === "POST" && url.pathname === "/api/chat") return handleChat(req, res);
      if (req.method === "POST" && url.pathname === "/api/telegram") return handleTelegram(req, res);
      if (url.pathname.startsWith("/api/")) return sendJson(res, 404, { error: "not found" });
      if (req.method !== "GET" && req.method !== "HEAD") return sendJson(res, 405, { error: "method not allowed" });
      return serveStatic(req, res, url.pathname);
    } catch (error) {
      if (!res.headersSent) return sendJson(res, 500, { error: error.message });
      return res.end();
    }
  });

  return server;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  loadEnvFile(join(fileURLToPath(new URL("..", import.meta.url)), ".env"));
  const provider = providerFromEnv();
  const port = Number(process.env.PORT || 8080);
  const host = process.env.HOST || "0.0.0.0";
  createServer({ provider }).listen(port, host, () => {
    console.log(`Muse Chat listening on http://${host}:${port}`);
    console.log(`Provider: ${provider.name}${provider.model ? ` (${provider.model})` : ""}` +
      (provider.name === "mock" ? " — offline demo mode, set OPENAI_API_KEY for live AI" : ""));
  });
}
