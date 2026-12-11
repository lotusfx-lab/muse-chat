import { test } from "node:test";
import assert from "node:assert/strict";

import { chunkText, parseTelegramUpdate, handleTelegramUpdate } from "../src/telegram.js";

test("chunkText keeps chunks within the limit", () => {
  const text = "word ".repeat(2000); // 10k chars
  const chunks = chunkText(text, 4096);
  assert.ok(chunks.length >= 2);
  for (const chunk of chunks) assert.ok(chunk.length <= 4096);
  assert.equal(chunks.join(" ").replace(/\s+/g, " ").trim().split(" ").length, 2000);
});

test("chunkText returns short text untouched", () => {
  assert.deepEqual(chunkText("hello"), ["hello"]);
});

test("parseTelegramUpdate extracts chat id and text", () => {
  const parsed = parseTelegramUpdate({ message: { chat: { id: 42 }, text: "  hi there " } });
  assert.deepEqual(parsed, { chatId: 42, text: "hi there" });
});

test("parseTelegramUpdate detects commands and ignores non-text updates", () => {
  assert.equal(parseTelegramUpdate({ message: { chat: { id: 1 }, text: "/help" } }).command, "/help");
  assert.equal(parseTelegramUpdate({ message: { chat: { id: 1 }, photo: [] } }), null);
  assert.equal(parseTelegramUpdate({}), null);
});

test("handleTelegramUpdate replies via the send callback", async () => {
  const sent = [];
  const result = await handleTelegramUpdate(
    { message: { chat: { id: 7 }, text: "hello" } },
    {
      send: async (chatId, text) => sent.push([chatId, text]),
      reply: async (text) => `echo: ${text}`,
    }
  );
  assert.equal(result.handled, true);
  assert.deepEqual(sent, [[7, "echo: hello"]]);
});

test("handleTelegramUpdate answers /start without calling the provider", async () => {
  const sent = [];
  let providerCalled = false;
  await handleTelegramUpdate(
    { message: { chat: { id: 7 }, text: "/start" } },
    {
      send: async (chatId, text) => sent.push(text),
      reply: async () => { providerCalled = true; return ""; },
    }
  );
  assert.equal(providerCalled, false);
  assert.match(sent[0], /Muse Chat on Telegram/);
});

test("handleTelegramUpdate reports provider errors to the user instead of throwing", async () => {
  const sent = [];
  await handleTelegramUpdate(
    { message: { chat: { id: 7 }, text: "boom" } },
    {
      send: async (chatId, text) => sent.push(text),
      reply: async () => { throw new Error("provider down"); },
    }
  );
  assert.match(sent[0], /provider down/);
});
