import { test } from "node:test";
import assert from "node:assert/strict";

import {
  validateMessages,
  buildMessages,
  chat,
  streamChat,
  conversationToMarkdown,
  lastUserText,
} from "../src/core.js";
import { MockProvider } from "../src/providers.js";

test("validateMessages accepts valid history and defaults role to user", () => {
  const out = validateMessages([{ content: "hi" }]);
  assert.deepEqual(out, [{ role: "user", content: "hi" }]);
});

test("validateMessages rejects bad input", () => {
  assert.throws(() => validateMessages("nope"), TypeError);
  assert.throws(() => validateMessages([]), /must not be empty/);
  assert.throws(() => validateMessages([{ role: "root", content: "x" }]), /role/);
  assert.throws(() => validateMessages([{ role: "user", content: "  " }]), /non-empty/);
  assert.throws(
    () => validateMessages(Array.from({ length: 101 }, () => ({ role: "user", content: "x" }))),
    /too many/
  );
});

test("buildMessages prepends the system prompt and drops history system messages", () => {
  const out = buildMessages(
    [
      { role: "system", content: "old" },
      { role: "user", content: "hello" },
    ],
    "be helpful"
  );
  assert.deepEqual(out, [
    { role: "system", content: "be helpful" },
    { role: "user", content: "hello" },
  ]);
});

test("buildMessages omits system prompt when empty", () => {
  const out = buildMessages([{ role: "user", content: "hi" }], "  ");
  assert.equal(out.length, 1);
});

test("chat() with MockProvider returns a non-empty reply naming the provider", async () => {
  const result = await chat(new MockProvider(), [{ role: "user", content: "hello" }]);
  assert.match(result.content, /Hello/);
  assert.equal(result.provider, "mock");
  assert.equal(result.model, "muse-demo-offline");
});

test("streamChat() yields chunks that reassemble into the reply", async () => {
  let text = "";
  for await (const chunk of streamChat(new MockProvider(), [{ role: "user", content: "who are you?" }])) {
    text += chunk;
  }
  assert.match(text, /Muse/);
});

test("MockProvider answers questions by acknowledging demo mode", async () => {
  const result = await chat(new MockProvider(), [{ role: "user", content: "What is the capital of France?" }]);
  assert.match(result.content, /capital of France/);
  assert.match(result.content, /offline demo mode/i);
});

test("lastUserText finds the latest user message", () => {
  assert.equal(
    lastUserText([
      { role: "user", content: "a" },
      { role: "assistant", content: "b" },
    ]),
    "a"
  );
  assert.equal(lastUserText([{ role: "assistant", content: "b" }]), "");
});

test("conversationToMarkdown renders both speakers", () => {
  const md = conversationToMarkdown([
    { role: "user", content: "hi" },
    { role: "assistant", content: "hello" },
  ], { date: new Date("2026-01-01T00:00:00Z") });
  assert.match(md, /\*\*You:\*\*\n\nhi/);
  assert.match(md, /\*\*Muse:\*\*/);
});
