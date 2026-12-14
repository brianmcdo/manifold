import fs from "node:fs";
import path from "node:path";
import { RuntimeExit } from "./exit.js";

export function buildOpeningMessages(manifest, inputValue, manifestDir) {
  const messages = [];
  if (manifest.goals !== undefined) {
    if (!Array.isArray(manifest.goals) || manifest.goals.some((goal) => typeof goal !== "string")) {
      throw new RuntimeExit(2, "invalid goals");
    }
    messages.push({ role: "system", content: manifest.goals.join("\n") });
  }
  if (manifest.prompt !== undefined) {
    if (typeof manifest.prompt !== "string") throw new RuntimeExit(2, "invalid prompt");
    let content = manifest.prompt;
    if (content.startsWith("./") || content.startsWith("../")) {
      const file = path.resolve(manifestDir, content);
      try {
        content = fs.readFileSync(file, "utf8");
      } catch {
        throw new RuntimeExit(2, "missing prompt file");
      }
    }
    messages.push({ role: "system", content });
  }
  if (inputValue !== undefined) {
    messages.push({ role: "user", content: JSON.stringify(inputValue) });
  }
  return messages;
}

export function toHookMessages(messages) {
  return messages.map((message) => ({
    role: message.role,
    content: message.content ?? "",
    toolCallId: message.role === "tool" ? message.toolCallId : null,
    toolCalls: message.role === "assistant" && Array.isArray(message.toolCalls)
      ? message.toolCalls.map((call) => ({
        id: call.id,
        name: call.name,
        arguments: call.arguments
      }))
      : []
  }));
}

export function fromHookMessages(hookMessages) {
  if (!Array.isArray(hookMessages)) throw new RuntimeExit(1, "messages must be an array");
  const names = new Map();
  for (const message of hookMessages) {
    if (message && message.role === "assistant" && Array.isArray(message.toolCalls)) {
      for (const call of message.toolCalls) {
        if (call && typeof call.id === "string") names.set(call.id, call.name);
      }
    }
  }
  return hookMessages.map((message) => {
    if (!message || typeof message !== "object") throw new RuntimeExit(1, "bad message replacement");
    if (!["system", "user", "assistant", "tool"].includes(message.role)) {
      throw new RuntimeExit(1, "bad message replacement");
    }
    if (typeof message.content !== "string") throw new RuntimeExit(1, "bad message replacement");
    if (message.role === "tool") {
      const name = typeof message.name === "string" && message.name !== ""
        ? message.name
        : names.get(message.toolCallId);
      if (typeof message.toolCallId !== "string" || message.toolCallId === "" || typeof name !== "string" || name === "") {
        throw new RuntimeExit(1, "bad message replacement");
      }
      return { role: "tool", name, toolCallId: message.toolCallId, content: message.content };
    }
    const out = { role: message.role, content: message.content };
    if (message.role === "assistant" && Array.isArray(message.toolCalls) && message.toolCalls.length > 0) {
      out.toolCalls = message.toolCalls.map((call) => {
        if (!call || typeof call.id !== "string" || call.id === "" || typeof call.name !== "string" || call.name === "") {
          throw new RuntimeExit(1, "bad message replacement");
        }
        const argumentsValue = call.arguments === undefined ? {} : call.arguments;
        return { id: call.id, name: call.name, arguments: argumentsValue };
      });
    }
    return out;
  });
}
