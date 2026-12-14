#!/usr/bin/env node
import fs from "node:fs";

const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const request = JSON.parse(Buffer.concat(chunks).toString("utf8"));
if (process.env.MANIFOLD_MODEL_LOG) {
  fs.appendFileSync(process.env.MANIFOLD_MODEL_LOG, `${JSON.stringify(request)}\n`);
}
const toolMessage = [...request.messages].reverse().find((message) => message.role === "tool");
if (!toolMessage) {
  const user = request.messages.find((message) => message.role === "user");
  const input = JSON.parse(user.content);
  process.stdout.write(`${JSON.stringify({
    message: {
      role: "assistant",
      content: "",
      toolCalls: [{ name: "citations", arguments: { query: input.question } }]
    }
  })}\n`);
} else {
  const payload = JSON.parse(toolMessage.content);
  const matches = Array.isArray(payload.matches) ? payload.matches : [];
  const answer = matches.length > 0 ? matches[0].excerpt : "No citation matched the question.";
  const citations = matches.map((match) => match.citation);
  process.stdout.write(`${JSON.stringify({
    message: { content: JSON.stringify({ answer, citations }) }
  })}\n`);
}
