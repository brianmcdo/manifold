#!/usr/bin/env node
import fs from "node:fs";

const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const request = JSON.parse(Buffer.concat(chunks).toString("utf8"));
if (process.env.MANIFOLD_MODEL_LOG) {
  fs.appendFileSync(process.env.MANIFOLD_MODEL_LOG, `${JSON.stringify(request)}\n`);
}
const steps = process.env.MANIFOLD_FAKE_STEPS ? JSON.parse(process.env.MANIFOLD_FAKE_STEPS) : null;
const response = steps
  ? steps[request.step - 1]
  : {
    message: {
      role: "assistant",
      content: JSON.stringify({ answer: "ok", citations: ["https://example.com/source"] })
    }
  };
if (!response) {
  process.stderr.write("scripted model has no step\n");
  process.exit(1);
}
process.stdout.write(`${JSON.stringify(response)}\n`);
