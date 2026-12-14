import fs from "node:fs";
import { RuntimeExit } from "./exit.js";

export async function readInput(inputPath, stdin) {
  let text;
  if (inputPath) {
    try {
      text = fs.readFileSync(inputPath, "utf8");
    } catch (err) {
      throw new RuntimeExit(2, `input unreadable: ${err.message}`);
    }
  } else if (stdin.isTTY) {
    return { absent: true };
  } else {
    const chunks = [];
    for await (const chunk of stdin) chunks.push(chunk);
    text = Buffer.concat(chunks.map((chunk) => (typeof chunk === "string" ? Buffer.from(chunk) : chunk))).toString("utf8");
  }
  if (text.trim() === "") return { absent: true };
  try {
    return { value: JSON.parse(text) };
  } catch (err) {
    throw new RuntimeExit(2, `bad input: ${err.message}`);
  }
}
