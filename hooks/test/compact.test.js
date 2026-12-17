import test from "node:test";
import assert from "node:assert/strict";
import run from "../src/compact.js";

function message(role, content, extra = {}) {
  if (role === "tool") {
    return { role, content, toolCallId: extra.toolCallId ?? "call_1", toolCalls: [] };
  }
  return {
    role,
    content,
    toolCallId: null,
    toolCalls: role === "assistant" ? (extra.toolCalls ?? []) : []
  };
}

function base(fields = {}) {
  return {
    hook: { id: "compact", on: "before_model" },
    agent: { name: "citation-researcher", version: "1.0.0" },
    step: 2,
    messages: [],
    tool: null,
    output: null,
    outputSchema: null,
    secrets: [],
    ...fields
  };
}

function freeze(value) {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

function messagesOfJsonLength(target) {
  const messages = [
    message("system", "s"),
    message("user", "u"),
    message("assistant", ""),
    message("user", "last")
  ];
  const baseLength = JSON.stringify(messages).length;
  messages[2].content = "m".repeat(target - baseLength);
  assert.equal(JSON.stringify(messages).length, target);
  return messages;
}

test("returns a copy of a transcript that already fits", () => {
  const messages = [message("system", "sys"), message("user", "What does the compact hook do?")];
  const event = base({ messages, secrets: [{ name: "FILE_TOKEN", value: "file-token-value" }] });
  const result = run(event);
  assert.equal(result.ok, true);
  assert.equal(result.error, null);
  assert.equal(result.tool, null);
  assert.equal(result.output, null);
  assert.equal(result.log, null);
  assert.deepEqual(Object.keys(result), ["ok", "messages", "tool", "output", "log", "error"]);
  assert.notEqual(result.messages, event.messages);
  assert.deepEqual(result.messages, messages);
  assert.equal(result.messages[1].content, "What does the compact hook do?");
});

test("redacts secrets in kept content and tool arguments", () => {
  const event = base({
    messages: [
      message("user", "file-token-value AKIAIOSFODNN7EXAMPLE"),
      message("assistant", "done", {
        toolCalls: [{ id: "call_1", name: "search", arguments: { query: "file-token-value" } }]
      })
    ],
    secrets: [{ name: "FILE_TOKEN", value: "file-token-value" }]
  });
  const result = run(event);
  assert.equal(result.ok, true);
  assert.equal(result.messages[0].content, "[REDACTED] [REDACTED]");
  assert.equal(result.messages[1].content, "done");
  assert.deepEqual(result.messages[1].toolCalls[0].arguments, { query: "[REDACTED]" });

  const plain = run(base({
    messages: [message("user", "What does the compact hook do?")],
    secrets: []
  }));
  assert.equal(plain.messages[0].content, "What does the compact hook do?");
});

test("replaces tool content longer than 2000, including the last message, and keeps 2000", () => {
  const event = base({
    messages: [
      message("user", "question"),
      message("tool", "t".repeat(2000), { toolCallId: "call_keep" }),
      message("tool", "T".repeat(2001), { toolCallId: "call_drop" })
    ]
  });
  const result = run(event);
  assert.equal(result.ok, true);
  assert.equal(result.messages[1].content, "t".repeat(2000));
  assert.equal(result.messages[1].toolCallId, "call_keep");
  assert.equal(result.messages[2].content, "[compacted tool result omitted]");
  assert.equal(result.messages[2].toolCallId, "call_drop");
  assert.equal(event.messages[2].content.length, 2001);
});

test("replaces an oversized tool result before the budget can drop that message", () => {
  const event = base({
    messages: [
      message("system", "s"),
      message("user", "u"),
      message("tool", "T".repeat(25000), { toolCallId: "call_tool" }),
      message("user", "last")
    ]
  });
  const result = run(event);
  assert.equal(result.ok, true);
  assert.equal(result.messages.length, 4);
  assert.equal(result.messages[2].content, "[compacted tool result omitted]");
  assert.equal(result.messages[2].toolCallId, "call_tool");
  assert.equal(event.messages[2].content.length, 25000);
});

test("clears non-final tool-call arguments whose JSON exceeds 500 and keeps the final assistant", () => {
  const atLimit = { q: "a".repeat(492) };
  const over = { q: "a".repeat(493) };
  assert.equal(JSON.stringify(atLimit).length, 500);
  assert.equal(JSON.stringify(over).length, 501);
  const event = base({
    messages: [
      message("system", "sys"),
      message("user", "question"),
      message("assistant", "", {
        toolCalls: [
          { id: "call_small", name: "search", arguments: atLimit },
          { id: "call_big", name: "search", arguments: over }
        ]
      }),
      message("assistant", "last", {
        toolCalls: [{ id: "call_final", name: "search", arguments: { q: "a".repeat(493) } }]
      })
    ]
  });
  const result = run(event);
  assert.equal(result.ok, true);
  assert.deepEqual(result.messages[2].toolCalls[0], {
    id: "call_small",
    name: "search",
    arguments: atLimit
  });
  assert.deepEqual(result.messages[2].toolCalls[1], {
    id: "call_big",
    name: "search",
    arguments: {}
  });
  assert.equal(result.messages[3].toolCalls[0].arguments.q.length, 493);
  assert.equal(event.messages[2].toolCalls[1].arguments.q.length, 493);
});

test("drops the oldest unprotected message once the JSON exceeds 24000 and keeps the boundary", () => {
  const exact = base({ messages: messagesOfJsonLength(24000) });
  const exactResult = run(exact);
  assert.equal(exactResult.ok, true);
  assert.equal(exactResult.messages.length, 4);
  assert.equal(JSON.stringify(exactResult.messages).length, 24000);

  const over = base({ messages: messagesOfJsonLength(24001) });
  const overResult = run(over);
  assert.equal(overResult.ok, true);
  assert.deepEqual(
    overResult.messages.map((item) => item.content),
    ["s", "u", "last"]
  );
  assert.equal(JSON.stringify(overResult.messages).length <= 24000, true);
});

test("keeps every system message, the first user message, and the last message", () => {
  const event = base({
    messages: [
      message("system", "s1"),
      message("assistant", "O".repeat(24000)),
      message("system", "s2"),
      message("user", "first"),
      message("user", "last")
    ]
  });
  const result = run(event);
  assert.equal(result.ok, true);
  assert.deepEqual(
    result.messages.map((item) => [item.role, item.content]),
    [
      ["system", "s1"],
      ["system", "s2"],
      ["user", "first"],
      ["user", "last"]
    ]
  );
});

test("drops assistant tool calls together with their tool results", () => {
  const messages = [message("system", "s"), message("user", "u")];
  const chunk = "r".repeat(300);
  let count = 0;
  while (JSON.stringify(messages).length <= 24000) {
    const id = `c${count}_0`;
    messages.push(message("assistant", "", {
      toolCalls: [{ id, name: "search", arguments: { q: String(count) } }]
    }));
    messages.push(message("tool", chunk, { toolCallId: id }));
    count += 1;
  }
  assert.equal(JSON.stringify(messages).length > 24000, true);
  assert.equal(count > 2, true);

  const result = run(base({ messages }));
  assert.equal(result.ok, true);
  assert.equal(result.messages.length < messages.length, true);
  assert.equal(JSON.stringify(result.messages).length <= 24000, true);
  assert.equal(result.messages[0].role, "system");
  assert.equal(result.messages[0].content, "s");
  assert.equal(result.messages.some((item) => item.role === "user" && item.content === "u"), true);

  const last = result.messages[result.messages.length - 1];
  assert.equal(last.role, "tool");
  const callIds = [];
  const resultIds = [];
  for (const item of result.messages) {
    if (item.role === "assistant") {
      for (const call of item.toolCalls) callIds.push(call.id);
    }
    if (item.role === "tool") resultIds.push(item.toolCallId);
  }
  for (const id of resultIds) assert.equal(callIds.includes(id), true, id);
  for (const id of callIds) assert.equal(resultIds.includes(id), true, id);
  assert.equal(callIds.includes(last.toolCallId), true);
});

test("keeps the assistant that issued the final tool result when that pair is over the limit", () => {
  const event = base({
    messages: [
      message("system", "s"),
      message("user", "u"),
      message("assistant", "A".repeat(24000), {
        toolCalls: [{ id: "c_last", name: "search", arguments: {} }]
      }),
      message("tool", "result", { toolCallId: "c_last" })
    ]
  });
  const result = run(event);
  assert.equal(result.ok, true);
  assert.equal(result.messages.length, 4);
  assert.equal(result.messages[2].toolCalls[0].id, "c_last");
  assert.equal(result.messages[3].toolCallId, "c_last");
  assert.equal(JSON.stringify(result.messages).length > 24000, true);
});

test("returns success when protected messages alone exceed 24000", () => {
  const messages = [message("system", "S".repeat(25000)), message("user", "question")];
  const event = base({ messages });
  const result = run(event);
  assert.equal(result.ok, true);
  assert.equal(result.error, null);
  assert.deepEqual(result.messages, messages);
  assert.equal(JSON.stringify(result.messages).length > 24000, true);
});

test("leaves a frozen input unchanged and repeats the same result", () => {
  const event = freeze(base({
    messages: [
      message("system", "sys"),
      message("user", "question"),
      message("tool", "T".repeat(2001), { toolCallId: "call_1" })
    ],
    secrets: [{ name: "FILE_TOKEN", value: "file-token-value" }]
  }));
  const snapshot = JSON.stringify(event);
  const first = run(event);
  const second = run(event);
  assert.equal(JSON.stringify(event), snapshot);
  assert.deepEqual(second, first);
  assert.equal(first.ok, true);
});

test("rejects a mismatched hook before a bad field, and names messages first", () => {
  const mismatched = run(base({ hook: { id: "log-tool", on: "before_model" }, messages: null }));
  assert.equal(mismatched.ok, false);
  assert.equal(mismatched.error.code, "hook_mismatch");
  assert.equal(mismatched.error.message, "compact expects before_model");
  assert.equal(mismatched.messages, null);
  assert.equal(mismatched.error.message.includes("file-token-value"), false);

  const identityFirst = run(base({ agent: null, messages: null }));
  assert.equal(identityFirst.error.code, "invalid_event");
  assert.equal(identityFirst.error.message, "agent must be an object");

  const messagesFirst = run(base({ messages: null, tool: { name: "search" } }));
  assert.equal(messagesFirst.error.code, "invalid_event");
  assert.equal(messagesFirst.error.message, "messages must be an array");
  assert.equal(messagesFirst.error.message.includes("\n"), false);

  assert.doesNotThrow(() => run(null));
  assert.deepEqual(run(null).error, { code: "invalid_event", message: "event must be an object" });
});
