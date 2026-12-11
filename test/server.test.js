import { test, before, after } from "node:test";
import assert from "node:assert/strict";

import { createServer } from "../src/server.js";
import { MockProvider } from "../src/providers.js";

let server;
let base;

before(async () => {
  server = createServer({ provider: new MockProvider() });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

async function postChat(body) {
  return fetch(`${base}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("GET /api/health reports ok and the provider", async () => {
  const res = await fetch(`${base}/api/health`);
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.ok, true);
  assert.equal(json.app, "muse-chat");
  assert.equal(json.provider, "mock");
});

test("GET /api/config never leaks a key", async () => {
  const json = await (await fetch(`${base}/api/config`)).json();
  assert.equal(json.provider, "mock");
  assert.equal("apiKey" in json, false);
});

test("POST /api/chat (JSON) returns an assistant reply", async () => {
  const res = await postChat({ messages: [{ role: "user", content: "hello" }] });
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.match(json.content, /Hello/);
  assert.equal(json.provider, "mock");
});

test("POST /api/chat (stream) returns SSE deltas ending in [DONE]", async () => {
  const res = await postChat({ messages: [{ role: "user", content: "hello" }], stream: true });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /text\/event-stream/);
  const text = await res.text();
  assert.match(text, /data: \{"delta":/);
  assert.match(text, /data: \[DONE\]/);
});

test("POST /api/chat rejects invalid messages with 400", async () => {
  const res = await postChat({ messages: [] });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /empty/);
});

test("POST /api/chat rejects malformed JSON with 400", async () => {
  const res = await fetch(`${base}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{not json",
  });
  assert.equal(res.status, 400);
});

test("unknown API routes 404 as JSON", async () => {
  const res = await fetch(`${base}/api/nope`);
  assert.equal(res.status, 404);
  assert.equal((await res.json()).error, "not found");
});

test("GET / serves the web app", async () => {
  const res = await fetch(`${base}/`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /text\/html/);
  assert.match(await res.text(), /Muse Chat/);
});

test("static assets are served with correct types", async () => {
  const css = await fetch(`${base}/styles.css`);
  assert.equal(css.status, 200);
  assert.match(css.headers.get("content-type"), /text\/css/);
  const js = await fetch(`${base}/app.js`);
  assert.match(js.headers.get("content-type"), /javascript/);
});

test("path traversal is blocked", async () => {
  const res = await fetch(`${base}/../package.json`);
  assert.notEqual(res.status, 200);
  const text = await res.text();
  assert.doesNotMatch(text, /"scripts"/);
});

test("POST /api/telegram without a token returns 503", async () => {
  const res = await fetch(`${base}/api/telegram`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message: { chat: { id: 1 }, text: "hi" } }),
  });
  assert.equal(res.status, 503);
});
