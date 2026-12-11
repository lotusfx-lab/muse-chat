import { test } from "node:test";
import assert from "node:assert/strict";

import {
  normalizeBaseUrl,
  parseSseDeltas,
  createProvider,
  providerFromEnv,
  MockProvider,
  OpenAICompatibleProvider,
} from "../src/providers.js";

async function collect(generator) {
  let text = "";
  for await (const chunk of generator) text += chunk;
  return text;
}

test("normalizeBaseUrl trims trailing slashes", () => {
  assert.equal(normalizeBaseUrl("https://api.openai.com/v1/"), "https://api.openai.com/v1");
  assert.equal(normalizeBaseUrl("http://localhost:11434/v1///"), "http://localhost:11434/v1");
});

test("createProvider defaults to mock with no config", () => {
  const p = createProvider();
  assert.ok(p instanceof MockProvider);
  assert.equal(p.name, "mock");
});

test("createProvider picks OpenAI-compatible when a key is present", () => {
  const p = createProvider({ apiKey: "sk-test", model: "m1" });
  assert.ok(p instanceof OpenAICompatibleProvider);
  assert.equal(p.model, "m1");
  assert.equal(p.baseUrl, "https://api.openai.com/v1");
});

test("createProvider rejects unknown types", () => {
  assert.throws(() => createProvider({ type: "carrier-pigeon" }), /unknown provider/);
});

test("providerFromEnv honours AI_PROVIDER=mock and OPENAI_* vars", () => {
  assert.ok(providerFromEnv({ AI_PROVIDER: "mock", OPENAI_API_KEY: "sk-x" }) instanceof MockProvider);
  const live = providerFromEnv({ OPENAI_API_KEY: "sk-x", OPENAI_MODEL: "llama3.1", OPENAI_BASE_URL: "http://localhost:11434/v1/" });
  assert.ok(live instanceof OpenAICompatibleProvider);
  assert.equal(live.model, "llama3.1");
  assert.equal(live.baseUrl, "http://localhost:11434/v1");
});

test("parseSseDeltas extracts delta content and stops at [DONE]", async () => {
  async function* source() {
    yield 'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n';
    yield 'data: {"choices":[{"delta":{"content":"lo"}}]}\n\ndata: [DONE]\n\n';
    yield 'data: {"choices":[{"delta":{"content":"ignored"}}]}\n\n';
  }
  assert.equal(await collect(parseSseDeltas(source())), "Hello");
});

test("OpenAICompatibleProvider streams from a fake fetch and sends auth + model", async () => {
  let seen;
  const fetchImpl = async (url, init) => {
    seen = { url, init };
    return {
      ok: true,
      headers: { get: () => "text/event-stream" },
      body: (async function* () {
        yield 'data: {"choices":[{"delta":{"content":"Hi "}}]}\n\n';
        yield 'data: {"choices":[{"delta":{"content":"there"}}]}\n\n';
        yield "data: [DONE]\n\n";
      })(),
    };
  };
  const provider = new OpenAICompatibleProvider({ baseUrl: "http://localhost:11434/v1", apiKey: "sk-k", model: "llama3.1", fetchImpl });
  const text = await collect(provider.streamChat([{ role: "user", content: "hi" }]));
  assert.equal(text, "Hi there");
  assert.equal(seen.url, "http://localhost:11434/v1/chat/completions");
  assert.equal(seen.init.headers.Authorization, "Bearer sk-k");
  assert.equal(JSON.parse(seen.init.body).model, "llama3.1");
  assert.equal(JSON.parse(seen.init.body).stream, true);
});

test("OpenAICompatibleProvider falls back to non-streaming JSON responses", async () => {
  const fetchImpl = async () => ({
    ok: true,
    headers: { get: () => "application/json" },
    json: async () => ({ choices: [{ message: { content: "full reply" } }] }),
  });
  const provider = new OpenAICompatibleProvider({ baseUrl: "https://example.test/v1", fetchImpl });
  assert.equal(await collect(provider.streamChat([{ role: "user", content: "hi" }])), "full reply");
});

test("OpenAICompatibleProvider surfaces HTTP errors with the status", async () => {
  const fetchImpl = async () => ({
    ok: false,
    status: 401,
    headers: { get: () => "application/json" },
    text: async () => '{"error":"bad key"}',
  });
  const provider = new OpenAICompatibleProvider({ baseUrl: "https://example.test/v1", fetchImpl });
  await assert.rejects(collect(provider.streamChat([{ role: "user", content: "hi" }])), /HTTP 401.*bad key/);
});
