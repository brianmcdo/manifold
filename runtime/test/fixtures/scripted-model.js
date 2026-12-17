#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const request = JSON.parse(Buffer.concat(chunks).toString("utf8"));
fs.appendFileSync(path.join(process.cwd(), "model.log"), `${JSON.stringify(request)}\n`);
const stepsPath = path.join(process.cwd(), "fake-steps.json");
const steps = fs.existsSync(stepsPath) ? JSON.parse(fs.readFileSync(stepsPath, "utf8")) : null;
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
