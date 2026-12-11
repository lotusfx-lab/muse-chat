#!/usr/bin/env node
// Muse Chat in the terminal — same core engine as the web app.
//
//   node src/cli.js "hello"                 one-shot question
//   node src/cli.js                         interactive REPL
//   node src/cli.js --mock "hi"             force offline demo mode
//   OPENAI_API_KEY=… node src/cli.js        live model from the environment
//   node src/cli.js --base-url http://localhost:11434/v1 --model llama3.1 "hi"

import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";

import { streamChat, DEFAULT_SYSTEM_PROMPT } from "./core.js";
import { createProvider, providerFromEnv } from "./providers.js";
import { loadEnvFile } from "./env.js";

const HELP = `Muse Chat (CLI)

Usage:
  muse-chat [options] [question]

Options:
  --mock               Use the built-in offline demo provider (no key, no network)
  --model <name>       Model name (default: OPENAI_MODEL env or gpt-4o-mini)
  --base-url <url>     OpenAI-compatible base URL (e.g. Ollama: http://localhost:11434/v1)
  --api-key <key>      API key (prefer the OPENAI_API_KEY env var)
  --system <prompt>    System prompt for this session
  --help, -h           Show this help

Interactive commands: /help  /clear  /exit
Environment: OPENAI_API_KEY, OPENAI_BASE_URL, OPENAI_MODEL, AI_PROVIDER`;

export function parseArgs(argv) {
  const options = { question: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = (name) => {
      const inline = arg.startsWith(`${name}=`) ? arg.slice(name.length + 1) : null;
      return inline ?? argv[++i];
    };
    if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--mock") options.mock = true;
    else if (arg.startsWith("--model")) options.model = value("--model");
    else if (arg.startsWith("--base-url")) options.baseUrl = value("--base-url");
    else if (arg.startsWith("--api-key")) options.apiKey = value("--api-key");
    else if (arg.startsWith("--system")) options.systemPrompt = value("--system");
    else if (arg.startsWith("--")) throw new Error(`unknown option: ${arg}\n\n${HELP}`);
    else options.question.push(arg);
  }
  if (options.model === undefined && !options.mock) {
    options.model = process.env.OPENAI_MODEL || process.env.AI_MODEL || undefined;
  }
  return options;
}

export function providerForOptions(options, env = process.env) {
  if (options.mock) return createProvider({ type: "mock" });
  if (options.baseUrl || options.model || options.apiKey) {
    return createProvider({
      type: "openai",
      baseUrl: options.baseUrl || env.OPENAI_BASE_URL || env.AI_BASE_URL,
      apiKey: options.apiKey || env.OPENAI_API_KEY || env.AI_API_KEY || "",
      model: options.model || "gpt-4o-mini",
    });
  }
  return providerFromEnv(env);
}

async function ask(provider, history, { systemPrompt, echoUser = true, out = output } = {}) {
  const userText = history[history.length - 1].content;
  if (echoUser) out.write(`\nYou: ${userText}\nMuse: `);
  let reply = "";
  for await (const chunk of streamChat(provider, history, { systemPrompt })) {
    reply += chunk;
    out.write(chunk);
  }
  out.write("\n");
  history.push({ role: "assistant", content: reply.trim() });
  return reply;
}

async function main(argv = process.argv.slice(2)) {
  loadEnvFile(new URL("../.env", import.meta.url));
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
    return;
  }
  if (options.help) {
    console.log(HELP);
    return;
  }

  const provider = providerForOptions(options);
  const systemPrompt = options.systemPrompt || DEFAULT_SYSTEM_PROMPT;
  const history = [];

  const question = options.question.join(" ").trim();
  if (question) {
    history.push({ role: "user", content: question });
    await ask(provider, history, { systemPrompt, echoUser: false });
    return;
  }

  console.log(`Muse Chat — ${provider.name}${provider.model ? ` (${provider.model})` : ""}` +
    (provider.name === "mock" ? " [offline demo]" : ""));
  console.log("Type a message, or /help. Ctrl+C to exit.\n");

  const rl = createInterface({ input, output, prompt: "You: " });
  rl.prompt();
  for await (const line of rl) {
    const text = line.trim();
    if (!text) {
      rl.prompt();
      continue;
    }
    if (text === "/exit" || text === "/quit") break;
    if (text === "/help") {
      console.log("/help  show this help\n/clear  forget the conversation\n/exit   quit\n");
      rl.prompt();
      continue;
    }
    if (text === "/clear") {
      history.length = 0;
      console.log("(conversation cleared)\n");
      rl.prompt();
      continue;
    }
    history.push({ role: "user", content: text });
    try {
      await ask(provider, history, { systemPrompt, echoUser: false });
    } catch (error) {
      history.pop();
      console.error(`\nError: ${error.message}`);
    }
    console.log();
    rl.prompt();
  }
  rl.close();
}

const isMain = process.argv[1] && import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  main().catch((error) => {
    console.error(`Error: ${error.message}`);
    process.exitCode = 1;
  });
}
