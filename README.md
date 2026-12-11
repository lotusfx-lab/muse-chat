# ✦ Muse Chat

A **platform-agnostic AI chat bot**. One small codebase, zero dependencies, no build step — Muse Chat runs:

| Where | How |
|---|---|
| 🌐 Any browser | Static web app (PWA) — GitHub Pages, Netlify, any static host, or served by the included Node server |
| 🖥️ Any server | `npm start` on Linux, macOS, Windows, Termux/Android, a Raspberry Pi, Docker, Fly.io, Render… |
| ⌨️ Terminal | `npm run chat` — interactive REPL or one-shot questions |
| ✈️ Telegram | Webhook adapter on the same server (`POST /api/telegram`) |

It talks to **any OpenAI-compatible AI provider** — OpenAI, Ollama, LM Studio, OpenRouter, Groq, Together, a local llama.cpp server, … — and it also ships with a built-in **offline demo mode** that needs no API key and no network, so the app works out of the box anywhere (including GitHub Pages, where there is no backend).

## Quick start

Requires **Node.js ≥ 18**. That's the only requirement — no `npm install` needed (there are no dependencies).

```bash
git clone https://github.com/lotusfx-lab/muse-chat.git
cd muse-chat

npm start          # web app + API on http://localhost:8080  (offline demo mode)
npm run chat       # terminal chat
npm test           # full test suite
```

Open <http://localhost:8080>, say hello. To get real AI answers, connect a model (below).

## Connecting a real model

Three ways, pick any:

**1. Server environment** (key stays on the server — best for shared deployments):

```bash
OPENAI_API_KEY=sk-…                 npm start
OPENAI_BASE_URL=http://localhost:11434/v1 OPENAI_MODEL=llama3.1 npm start   # Ollama
OPENAI_BASE_URL=https://openrouter.ai/api/v1 OPENAI_MODEL=…      npm start   # OpenRouter
```

**2. CLI flags**: `npm run chat -- --base-url http://localhost:11434/v1 --model llama3.1 "hi"` (or set `OPENAI_API_KEY`).

**3. Browser "Direct API" mode**: open **⚙ Settings** in the web UI, pick a provider preset (OpenRouter free / OpenAI / Groq / local Ollama — this fills the base URL + model and switches to Direct mode), paste your key, and save. The key is stored only in your browser's local storage and sent only to the provider you chose — this is how the static GitHub Pages site reaches a live model.

| Variable | Default | Meaning |
|---|---|---|
| `PORT` / `HOST` | `8080` / `0.0.0.0` | Server bind address |
| `AI_PROVIDER` | auto | `mock` (offline demo) or `openai` (OpenAI-compatible) |
| `OPENAI_API_KEY` (alias `AI_API_KEY`) | — | Provider API key (server-side only) |
| `OPENAI_BASE_URL` (alias `AI_BASE_URL`) | `https://api.openai.com/v1` | Any OpenAI-compatible endpoint |
| `OPENAI_MODEL` (alias `AI_MODEL`) | `gpt-4o-mini` | Model name |
| `SYSTEM_PROMPT` | built-in Muse prompt | Default system prompt |
| `CORS_ORIGIN` | `*` | Allowed CORS origin for `/api/*` |
| `TELEGRAM_BOT_TOKEN` | — | Enables the Telegram webhook |
| `TELEGRAM_WEBHOOK_SECRET` | — | Optional webhook secret header check |

With no key and no custom base URL, Muse Chat automatically uses the offline demo provider — great for trying the UI and for tests/CI.

The server and CLI also auto-load a local `.env` file in the project root if one exists (see `.env.example`; `.env` is gitignored — existing shell variables always take precedence). Free-tier example with [OpenRouter](https://openrouter.ai): set `OPENAI_BASE_URL=https://openrouter.ai/api/v1`, your `OPENAI_API_KEY`, and a free model such as `meta/muse-ember-1.1:free` (check the live `GET /models` list — free offerings rotate, and the no-credit free tier is rate-limited).

## Telegram

1. Talk to [@BotFather](https://t.me/BotFather) and create a bot → get the token.
2. Run the server with `TELEGRAM_BOT_TOKEN=<token>` (plus your `OPENAI_*` vars for live answers).
3. Point the webhook at your server:
   `https://api.telegram.org/bot<TOKEN>/setWebhook?url=https://YOUR-HOST/api/telegram`
4. Message your bot. `/start` / `/help` / `/clear` are built in; replies stream through the same core engine and are chunked to Telegram's 4096-character limit.

## Deploy

- **GitHub Pages** (demo/direct modes): already wired up — `.github/workflows/pages.yml` publishes `public/` on every push to `main`. Enable *Settings → Pages → Source: GitHub Actions* once. Full live answers on Pages work via *Direct API* mode with the built-in provider presets (bring-your-own-key; static hosting cannot hold a server secret).
- **Docker**: `docker build -t muse-chat . && docker run -p 8080:8080 -e OPENAI_API_KEY=sk-… muse-chat` (see `Dockerfile` / `docker-compose.yml`).
- **Any static host** (Netlify, Vercel, Cloudflare Pages…): serve the `public/` folder; use Direct API mode or point it at a deployed Muse Chat server.
- **Anywhere Node 18+ runs**: `npm start`. The server has zero dependencies and no native modules, so it also runs happily in Termux on Android.

## Features

- Streaming replies (SSE) in web, CLI and API; typing indicator; stop button
- Safe Markdown-lite rendering (code blocks, bold/italic, links, lists) — all HTML escaped
- Conversation history + settings persisted in the browser; export chat as Markdown
- Dark/light theme, mobile-friendly PWA with offline app shell (service worker)
- One-shot and interactive CLI (`/help`, `/clear`, `/exit`)
- Telegram adapter with per-chat conversation memory
- Health/config endpoints (`/api/health`, `/api/config` — never exposes keys)

## Architecture

```
public/          Web UI — vanilla HTML/CSS/JS, no build step (the GitHub Pages site)
src/core.js      Platform-agnostic chat engine: validation, system prompt, streaming
src/providers.js MockProvider (offline) + OpenAICompatibleProvider (any compatible API)
src/server.js    Zero-dependency Node server: static files + /api/chat (JSON & SSE) + Telegram webhook
src/cli.js       Terminal front-end over the same core
src/telegram.js  Telegram parsing/chunking/sending over the same core
test/            node:test suites for core, providers, server, CLI, Telegram
```

Every front-end (browser, server, terminal, Telegram) funnels into `core.js` + a *provider*, so adding a platform means writing one thin adapter — see the Telegram adapter as the template.

```mermaid
flowchart LR
  Web["🌐 Web UI<br/>(public/)"] -->|"POST /api/chat"| Server["🖥️ Server<br/>(src/server.js)"]
  Web -->|"Direct API"| Provider
  CLI["⌨️ CLI<br/>(src/cli.js)"] --> Core["Core engine<br/>(src/core.js)"]
  Telegram["✈️ Telegram bot"] -->|"POST /api/telegram"| Server
  Server --> Core
  Core --> Provider["AI provider<br/>OpenAI-compatible<br/>or offline mock"]
```

## Development

```bash
npm test                  # node:test — core, providers, server, CLI, Telegram
npm run check             # syntax-check every JS file
npm run demo              # server forced into offline demo mode
```

Run `npm test` before pushing; CI (`.github/workflows/ci.yml`) runs the suite on Node 18/20/22 for every push and PR.

## Security notes

- API keys live in server env vars or your browser's local storage — never in the repo (`.gitignore` covers `.env`).
- `/api/config` exposes only provider/model names, never keys.
- Request bodies are size-limited (1 MB, ≤100 messages, ≤32k chars/message); static serving blocks path traversal.
- For public deployments, set `CORS_ORIGIN` to your site's origin and consider putting the server behind HTTPS (all hosts above do this for you).

## License

MIT — see [LICENSE](LICENSE).
