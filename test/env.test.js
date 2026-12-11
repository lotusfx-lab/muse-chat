import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { parseEnvText, loadEnvFile } from "../src/env.js";

test("parseEnvText parses pairs, quotes, exports and comments", () => {
  const values = parseEnvText([
    "# comment",
    "OPENAI_API_KEY=sk-test-123",
    'OPENAI_BASE_URL="https://openrouter.ai/api/v1"',
    "export OPENAI_MODEL='some/model'",
    "",
    "NOT_A_PAIR",
    "SPACED = value with spaces ",
  ].join("\n"));
  assert.equal(values.OPENAI_API_KEY, "sk-test-123");
  assert.equal(values.OPENAI_BASE_URL, "https://openrouter.ai/api/v1");
  assert.equal(values.OPENAI_MODEL, "some/model");
  assert.equal(values.SPACED, "value with spaces");
  assert.equal("NOT_A_PAIR" in values, false);
});

test("loadEnvFile fills missing vars but never overrides existing ones", () => {
  const dir = mkdtempSync(join(tmpdir(), "muse-chat-env-"));
  const file = join(dir, ".env");
  writeFileSync(file, "A=from-file\nB=from-file\n");
  const target = { A: "already-set" };
  const loaded = loadEnvFile(file, target);
  assert.equal(target.A, "already-set");
  assert.equal(target.B, "from-file");
  assert.deepEqual(loaded, ["B"]);
});

test("loadEnvFile is a no-op for a missing file", () => {
  assert.deepEqual(loadEnvFile("/nonexistent/.env", {}), []);
});
