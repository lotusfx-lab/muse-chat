import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { parseArgs, providerForOptions } from "../src/cli.js";

const run = promisify(execFile);
const CLI = new URL("../src/cli.js", import.meta.url).pathname;

test("parseArgs collects the question and flags", () => {
  const opts = parseArgs(["--mock", "hello", "there"]);
  assert.equal(opts.mock, true);
  assert.deepEqual(opts.question, ["hello", "there"]);
});

test("parseArgs rejects unknown options", () => {
  assert.throws(() => parseArgs(["--nope"]), /unknown option/);
});

test("parseArgs supports --flag=value and --flag value forms", () => {
  const a = parseArgs(["--model=llama3.1", "--base-url", "http://localhost:11434/v1", "hi"]);
  assert.equal(a.model, "llama3.1");
  assert.equal(a.baseUrl, "http://localhost:11434/v1");
});

test("providerForOptions(--mock) always returns the offline provider", () => {
  const p = providerForOptions({ mock: true }, { OPENAI_API_KEY: "sk-real" });
  assert.equal(p.name, "mock");
});

test("CLI one-shot with --mock answers and exits 0", async () => {
  const { stdout } = await run(process.execPath, [CLI, "--mock", "hello"]);
  assert.match(stdout, /Hello/);
  assert.doesNotMatch(stdout, /You:/);
});

test("CLI --help prints usage and exits 0", async () => {
  const { stdout } = await run(process.execPath, [CLI, "--help"]);
  assert.match(stdout, /Muse Chat \(CLI\)/);
  assert.match(stdout, /--mock/);
});

test("CLI refuses unknown options with exit code 2", async () => {
  await assert.rejects(
    run(process.execPath, [CLI, "--bogus"]),
    (error) => error.code === 2 && /unknown option/.test(error.stderr)
  );
});
