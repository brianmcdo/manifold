import test from "node:test";
import assert from "node:assert/strict";
import run from "../src/redact-secrets.js";

function base(fields = {}) {
  return {
    hook: { id: "redact-secrets", on: "before_tool" },
    agent: { name: "citation-researcher", version: "1.0.0" },
    step: 1,
    messages: null,
    tool: {
      name: "search",
      callId: "call_1",
      arguments: { query: "manifold" },
      result: null,
      isError: false
    },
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

function argumentsOf(event) {
  return run(event).tool.arguments;
}

test("redacts the specimen arguments and copies the rest of the tool", () => {
  const event = base({
    tool: {
      name: "search",
      callId: "call_1",
      arguments: {
        query: "docs for AKIAIOSFODNN7EXAMPLE",
        token: "file-token-value"
      },
      result: null,
      isError: false
    },
    secrets: [{ name: "FILE_TOKEN", value: "file-token-value" }]
  });
  const first = run(event);
  const second = run(event);
  assert.deepEqual(second, first);
  assert.equal(first.ok, true);
  assert.equal(first.error, null);
  assert.equal(first.messages, null);
  assert.equal(first.output, null);
  assert.equal(first.log, null);
  assert.deepEqual(Object.keys(first), ["ok", "messages", "tool", "output", "log", "error"]);
  assert.notEqual(first.tool, event.tool);
  assert.equal(first.tool.name, "search");
  assert.equal(first.tool.callId, "call_1");
  assert.equal(first.tool.result, null);
  assert.equal(first.tool.isError, false);
  assert.deepEqual(first.tool.arguments, {
    query: "docs for [REDACTED]",
    token: "[REDACTED]"
  });
  assert.deepEqual(Object.keys(first.tool.arguments), ["query", "token"]);
});

test("replaces a sensitive key's whole string and leaves other JSON types", () => {
  const argumentsValue = {
    api_key: "a",
    "api-key": "b",
    apikey: "c",
    API_KEY: "p",
    secret: "d",
    token: "prefix file-token-value suffix",
    Token: "q",
    password: "f",
    passwd: "g",
    pwd: "h",
    authorization: "i",
    Authorization: "r",
    access_token: "j",
    "access-token": "k",
    accesstoken: "l",
    refresh_token: "m",
    "refresh-token": "n",
    refreshtoken: "o",
    secret_key: "s",
    "x-api-key": "x",
    client_secret: "c",
    aws_secret_access_key: "w",
    private_key: "k",
    tokens: "keep-tokens",
    tokenCount: 4,
    query: "visible",
    count: 7,
    flag: true,
    missing: null,
    tokenNumber: 12345678
  };
  const result = argumentsOf(base({
    tool: { ...base().tool, arguments: argumentsValue }
  }));
  for (const key of [
    "api_key",
    "api-key",
    "apikey",
    "API_KEY",
    "secret",
    "token",
    "Token",
    "password",
    "passwd",
    "pwd",
    "authorization",
    "Authorization",
    "access_token",
    "access-token",
    "accesstoken",
    "refresh_token",
    "refresh-token",
    "refreshtoken",
    "secret_key",
    "x-api-key",
    "client_secret",
    "aws_secret_access_key",
    "private_key"
  ]) {
    assert.equal(result[key], "[REDACTED]", key);
  }
  assert.equal(result.tokens, "keep-tokens");
  assert.equal(result.tokenCount, 4);
  assert.equal(result.query, "visible");
  assert.equal(result.count, 7);
  assert.equal(result.flag, true);
  assert.equal(result.missing, null);
  assert.equal(result.tokenNumber, 12345678);
  assert.deepEqual(Object.keys(result), Object.keys(argumentsValue));
});

test("replaces an 8-character secret substring, keeps a 7-character secret, and prefers the longer secret", () => {
  const eight = argumentsOf(base({
    secrets: [{ name: "SHORT", value: "12345678" }],
    tool: { ...base().tool, arguments: { query: "xx12345678yy" } }
  }));
  assert.equal(eight.query, "xx[REDACTED]yy");

  const seven = argumentsOf(base({
    secrets: [{ name: "TINY", value: "1234567" }],
    tool: { ...base().tool, arguments: { query: "xx1234567yy" } }
  }));
  assert.equal(seven.query, "xx1234567yy");

  const longer = argumentsOf(base({
    secrets: [
      { name: "SHORT", value: "abcdefgh" },
      { name: "LONG", value: "abcdefghijkl" }
    ],
    tool: { ...base().tool, arguments: { query: "xxabcdefghijklyy" } }
  }));
  assert.equal(longer.query, "xx[REDACTED]yy");
});

test("redacts nested array strings, configured secrets, and patterns without renaming keys", () => {
  const event = base({
    secrets: [{ name: "FILE_TOKEN", value: "file-token-value" }],
    tool: {
      ...base().tool,
      arguments: {
        query: "prefix file-token-value and AKIAIOSFODNN7EXAMPLE suffix",
        filters: ["keep", "AKIAIOSFODNN7EXAMPLE"],
        nested: { note: "akiaiosfodnn7example" }
      }
    }
  });
  const result = argumentsOf(event);
  assert.equal(
    result.query,
    "prefix [REDACTED] and [REDACTED] suffix"
  );
  assert.deepEqual(result.filters, ["keep", "[REDACTED]"]);
  assert.equal(result.nested.note, "akiaiosfodnn7example");
  assert.deepEqual(Object.keys(result), ["query", "filters", "nested"]);
  assert.deepEqual(Object.keys(result.nested), ["note"]);
});

test("applies every fixed pattern and does not rescan an inserted placeholder", () => {
  const samples = [
    ["docs for AKIAIOSFODNN7EXAMPLE", "docs for [REDACTED]"],
    [`ghp_${"a".repeat(36)}`, "[REDACTED]"],
    [`github_pat_${"a".repeat(20)}`, "[REDACTED]"],
    [`xoxb-${"1".repeat(10)}`, "[REDACTED]"],
    [`sk-${"a".repeat(20)}`, "[REDACTED]"],
    [`sk-proj-${"a".repeat(20)}`, "[REDACTED]"],
    [`sk-ant-${"b".repeat(20)}`, "[REDACTED]"],
    ["sk-abc", "sk-abc"],
    [`sk-${"a".repeat(19)}`, `sk-${"a".repeat(19)}`],
    [
      "-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----",
      "[REDACTED]"
    ],
    ["token=supersecret", "[REDACTED]"],
    ["Token = supersecret", "[REDACTED]"],
    ["see token=abc def", "see [REDACTED] def"],
    ["Authorization: Bearer abcdefghijklmnop", "[REDACTED]"],
    ["use Authorization: Bearer abcdefghijklmnop now", "use [REDACTED] now"],
    ['token = "two words here"', "[REDACTED]"],
    ["api_key = hunter2hunter2", "[REDACTED]"],
    ['note password="hunter two" end', "note [REDACTED] end"],
    ["the password is swordfish", "the password is swordfish"],
    ['{"api_key":"abcdef1234567890"}', "{[REDACTED]}"]
  ];
  for (const [query, expected] of samples) {
    const result = argumentsOf(base({
      tool: { ...base().tool, arguments: { query } }
    }));
    assert.equal(result.query, expected, query);
  }

  const placeholder = argumentsOf(base({
    secrets: [
      { name: "LONG", value: "supersecret12" },
      { name: "WORD", value: "REDACTED" }
    ],
    tool: { ...base().tool, arguments: { query: "supersecret12" } }
  }));
  assert.equal(placeholder.query, "[REDACTED]");

  const original = argumentsOf(base({
    secrets: [{ name: "WORD", value: "REDACTED" }],
    tool: { ...base().tool, arguments: { query: "[REDACTED]" } }
  }));
  assert.equal(original.query, "[[REDACTED]]");

  const stringArgument = argumentsOf(base({
    tool: { ...base().tool, arguments: "AKIAIOSFODNN7EXAMPLE" }
  }));
  assert.equal(stringArgument, "[REDACTED]");
  const first = run(base({
    tool: { ...base().tool, arguments: { query: "AKIAIOSFODNN7EXAMPLE" } }
  }));
  const second = run(base({
    tool: { ...base().tool, arguments: { query: "AKIAIOSFODNN7EXAMPLE" } }
  }));
  assert.deepEqual(second.tool.arguments, first.tool.arguments);
  assert.equal(second.tool.arguments.query, "[REDACTED]");
});

test("redacts a sensitive key's whole value, including arrays, objects, and numbers", () => {
  const result = argumentsOf(base({
    tool: {
      ...base().tool,
      arguments: {
        password: ["hunter2hunter2"],
        token: { value: "abcdef1234567890" },
        api_key: 123456789,
        query: "visible"
      }
    }
  }));
  assert.equal(result.password, "[REDACTED]");
  assert.equal(result.token, "[REDACTED]");
  assert.equal(result.api_key, "[REDACTED]");
  assert.equal(result.query, "visible");
});

test("replaces object keys that equal a configured secret and keeps one colliding key", () => {
  const secret = "file-token-value";
  const other = "other-secret";
  const result = argumentsOf(base({
    secrets: [
      { name: "FILE_TOKEN", value: secret },
      { name: "OTHER", value: other }
    ],
    tool: {
      ...base().tool,
      arguments: {
        [secret]: "first",
        [other]: "second",
        query: "visible"
      }
    }
  }));
  assert.equal(Object.hasOwn(result, secret), false);
  assert.equal(Object.hasOwn(result, other), false);
  assert.equal(result["[REDACTED]"], "first");
  assert.equal(result.query, "visible");
  assert.deepEqual(Object.keys(result), ["[REDACTED]", "query"]);
  assert.equal(JSON.stringify(result).includes(secret), false);

  const collided = argumentsOf(base({
    secrets: [{ name: "FILE_TOKEN", value: secret }],
    tool: {
      ...base().tool,
      arguments: {
        "[REDACTED]": "kept",
        [secret]: "dropped"
      }
    }
  }));
  assert.deepEqual(collided, { "[REDACTED]": "kept" });

  const short = argumentsOf(base({
    secrets: [{ name: "TINY", value: "1234567" }],
    tool: { ...base().tool, arguments: { "1234567": "stay" } }
  }));
  assert.equal(short["1234567"], "stay");
});

test("does not assign __proto__ onto the prototype", () => {
  const input = JSON.parse('{"__proto__":{"admin":true},"query":"ok"}');
  const result = argumentsOf(base({
    tool: { ...base().tool, arguments: input }
  }));
  assert.equal(Object.prototype.admin, undefined);
  assert.equal(Object.hasOwn(result, "__proto__"), true);
  assert.deepEqual(result["__proto__"], { admin: true });
  assert.equal(result.query, "ok");
  assert.equal(result.admin, undefined);
  assert.equal(Object.getPrototypeOf(result), Object.prototype);
});

test("leaves a frozen input unchanged", () => {
  const event = freeze(base({
    secrets: [{ name: "FILE_TOKEN", value: "file-token-value" }],
    tool: {
      name: "search",
      callId: "call_1",
      arguments: { query: "docs for AKIAIOSFODNN7EXAMPLE", token: "file-token-value" },
      result: null,
      isError: false
    }
  }));
  const snapshot = JSON.stringify(event);
  const first = run(event);
  const second = run(event);
  assert.equal(JSON.stringify(event), snapshot);
  assert.deepEqual(second, first);
});

test("rejects a mismatched hook and a bad field without revealing the secret", () => {
  const secret = "file-token-value";
  const mismatched = run(base({
    hook: { id: "redact-secrets", on: "before_model" },
    secrets: [{ name: "FILE_TOKEN", value: secret }],
    tool: { ...base().tool, arguments: { query: secret } }
  }));
  assert.equal(mismatched.error.code, "hook_mismatch");
  assert.equal(mismatched.error.message, "redact-secrets expects before_tool");
  assert.equal(mismatched.tool, null);
  assert.equal(mismatched.error.message.includes(secret), false);

  const messagesFirst = run(base({ messages: [], tool: null }));
  assert.equal(messagesFirst.error.code, "invalid_event");
  assert.equal(messagesFirst.error.message, "messages must be null");

  const badStep = run(base({
    step: 0,
    secrets: [{ name: "FILE_TOKEN", value: secret }]
  }));
  assert.equal(badStep.error.message, "step must be an integer >= 1");
  assert.equal(badStep.error.message.includes(secret), false);
  assert.equal(badStep.error.message.includes("\n"), false);
  assert.doesNotThrow(() => run(null));
  assert.equal(run(null).error.code, "invalid_event");
});
