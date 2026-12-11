// Minimal .env loader (no dependencies, works on every Node >= 18).
// Existing environment variables always win — the file only fills gaps.
// Used by the server and CLI entry points so a key can live in a local
// .env file (gitignored) instead of your shell history.

import { readFileSync } from "node:fs";

export function parseEnvText(text) {
  const values = {};
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    values[match[1]] = value;
  }
  return values;
}

/** Load KEY=VALUE pairs from `path` into `target` (default process.env). Returns loaded keys. */
export function loadEnvFile(path = ".env", target = process.env) {
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return [];
  }
  const loaded = [];
  for (const [key, value] of Object.entries(parseEnvText(text))) {
    if (target[key] === undefined) {
      target[key] = value;
      loaded.push(key);
    }
  }
  return loaded;
}
