import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const README = fs.readFileSync(fileURLToPath(new URL("../README.md", import.meta.url)), "utf8").replace(/\r\n/g, "\n");
const BIN = fileURLToPath(new URL("../bin/operator-graph.mjs", import.meta.url));

// The text of a "## Title" section, up to the next "## " heading.
function section(title) {
  const part = README.split(/^## /m).find((s) => s.startsWith(title + "\n"));
  assert.ok(part, `README has a "## ${title}" section`);
  return part;
}

test("the README's usage block lists exactly the options --help prints", () => {
  const help = spawnSync(process.execPath, [BIN, "--help"], { encoding: "utf8" }).stdout.replace(/\r\n/g, "\n");
  const helpOptions = help.split("Options:\n")[1].split("\n\n")[0].split("\n");
  const block = /```text\n([\s\S]*?)```/.exec(section("Usage"));
  assert.ok(block, "Usage has a text block");
  const readmeOptions = block[1].split("\n\n")[1].trimEnd().split("\n");
  assert.deepEqual(readmeOptions, helpOptions);
});

test("the README states the palette rule: the first matching group colors a page", () => {
  const text = README.replace(/\s+/g, " ");
  assert.match(text, /a page takes the color of the \*\*first\*\* matching group, which is how Obsidian behaves/);
  assert.match(text, /`tag:#orphan` \(usually last\) therefore colors only pages that no other group claims/);
  assert.doesNotMatch(text, /\b(later|last)\b[^.]*\bwins?\b/i, "nothing may say later groups win");
});

test("the README makes LAN sharing an explicit opt-in, beside the privacy note", () => {
  const privacy = section("Privacy");
  assert.match(privacy, /private/);
  assert.match(privacy, /127\.0\.0\.1/);
  assert.match(privacy, /--host 0\.0\.0\.0/);
  assert.doesNotMatch(README, /all interfaces by default/);
});
