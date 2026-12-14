#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
let args;
try {
  args = JSON.parse(Buffer.concat(chunks).toString("utf8"));
} catch {
  process.exit(1);
}
if (typeof args.query !== "string") process.exit(1);

const stop = new Set([
  "what", "does", "the", "do", "with", "from", "that", "this", "and", "for",
  "how", "when", "where", "which", "who", "why", "can", "are", "was", "has"
]);
const tokens = (args.query.match(/[A-Za-z0-9]+/g) ?? [])
  .map((token) => token.toLowerCase())
  .filter((token) => !stop.has(token));

const fixturesDir = path.resolve(process.cwd(), "..", "..", "fixtures");
let names;
try {
  names = fs.readdirSync(fixturesDir);
} catch {
  process.exit(1);
}
if (tokens.length === 0) {
  process.stdout.write(`${JSON.stringify({ matches: [] })}\n`);
  process.exit(0);
}

const matches = [];
for (const name of names.filter((entry) => entry.endsWith(".md")).sort()) {
  const text = fs.readFileSync(path.join(fixturesDir, name), "utf8");
  if (!tokens.every((token) => text.toLowerCase().includes(token))) continue;
  const lines = text.split("\n").map((line) => line.replace(/\r$/, ""));
  let excerpt = lines.find((line) => tokens.every((token) => line.toLowerCase().includes(token)));
  if (excerpt === undefined) excerpt = lines.find((line) => line !== "") ?? "";
  matches.push({ citation: `fixtures/${name}`, excerpt });
}
matches.sort((left, right) => (left.citation < right.citation ? -1 : left.citation > right.citation ? 1 : 0));
process.stdout.write(`${JSON.stringify({ matches })}\n`);
