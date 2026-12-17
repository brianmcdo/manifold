import { spawn } from "node:child_process";
import { childEnv } from "./child-env.js";

const MAX_STDOUT_BYTES = 8 * 1024 * 1024;

export function buildModelRequest(manifest, step, messages) {
  const source = manifest.model ?? {};
  const model = {
    id: source.id,
    fallback: Array.isArray(source.fallback) ? source.fallback : [],
    images: source.images === true,
    providerTools: Array.isArray(source.providerTools) ? source.providerTools : []
  };
  if (typeof source.reasoning === "number") model.reasoning = source.reasoning;
  const policySource = manifest.policy ?? {};
  const policy = {
    toolChoice: policySource.toolChoice ?? "auto",
    parallelToolCalls: policySource.parallelToolCalls === true
  };
  if (Object.prototype.hasOwnProperty.call(policySource, "maxSteps")) {
    policy.maxSteps = policySource.maxSteps;
  }
  const tools = policy.toolChoice === "none" || !manifest.tools
    ? []
    : Object.entries(manifest.tools).map(([name, tool]) => {
      const parameters = { type: "object", additionalProperties: true };
      if (typeof tool.progress === "string") {
        parameters.properties = { [tool.progress]: { type: "string" } };
      }
      return {
        name,
        description: typeof tool.description === "string" ? tool.description : "",
        parameters
      };
    });
  return { model, policy, step, messages, tools };
}

export function normalizeAssistant(step, message) {
  if (!message || typeof message !== "object" || Array.isArray(message)) {
    return { error: "model response message is not an object" };
  }
  const role = message.role ?? "assistant";
  if (role !== "assistant") return { error: `model response role ${role}` };
  if (message.content !== undefined && typeof message.content !== "string") {
    return { error: "model content must be a string" };
  }
  const assistant = { role: "assistant", content: message.content ?? "" };
  if (!Array.isArray(message.toolCalls) || message.toolCalls.length === 0) {
    return { message: assistant };
  }
  const toolCalls = [];
  for (let index = 0; index < message.toolCalls.length; index += 1) {
    const call = message.toolCalls[index];
    if (!call || typeof call !== "object" || typeof call.name !== "string" || call.name === "") {
      return { error: "tool call missing name" };
    }
    const argumentsValue = call.arguments === undefined ? {} : call.arguments;
    if (argumentsValue === null || typeof argumentsValue !== "object" || Array.isArray(argumentsValue)) {
      return { error: "tool call arguments must be an object" };
    }
    const id = typeof call.id === "string" && call.id !== "" ? call.id : `c${step}_${index}`;
    toolCalls.push({ id, name: call.name, arguments: argumentsValue });
  }
  assistant.toolCalls = toolCalls;
  return { message: assistant };
}

export function callModel(cmd, request, cwd) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const child = spawn(cmd, [], {
      cwd,
      env: childEnv(),
      stdio: ["pipe", "pipe", "inherit"]
    });
    let stdout = "";
    let received = 0;
    let tooLarge = false;
    const stopForSize = () => {
      if (tooLarge) return;
      tooLarge = true;
      stdout = "";
      try { child.kill("SIGKILL"); } catch { /* already exited */ }
    };
    child.on("error", (err) => finish({ error: err.message }));
    child.stdout.setEncoding("utf8");
    child.stdout.on("error", () => {});
    child.stdout.on("data", (chunk) => {
      if (tooLarge) return;
      const bytes = Buffer.byteLength(chunk);
      if (received + bytes > MAX_STDOUT_BYTES) {
        stopForSize();
        return;
      }
      received += bytes;
      stdout += chunk;
    });
    child.on("close", (status) => {
      if (tooLarge) return finish({ error: "model output too large" });
      if (status !== 0) return finish({ error: `model exited ${status}` });
      let body;
      try {
        body = JSON.parse(stdout);
      } catch (err) {
        return finish({ error: `model returned non-json: ${err.message}` });
      }
      if (!body || typeof body !== "object" || Array.isArray(body) || !body.message || typeof body.message !== "object" || Array.isArray(body.message)) {
        return finish({ error: "model response missing message" });
      }
      finish(normalizeAssistant(request.step, body.message));
    });
    child.stdin.on("error", (err) => {
      if (err && (err.code === "EPIPE" || err.code === "ERR_STREAM_DESTROYED")) return;
    });
    try {
      child.stdin.write(`${JSON.stringify(request)}\n`);
      child.stdin.end();
    } catch (err) {
      if (err && (err.code === "EPIPE" || err.code === "ERR_STREAM_DESTROYED")) return;
      finish({ error: err.message });
    }
  });
}
