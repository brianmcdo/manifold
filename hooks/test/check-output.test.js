import test from "node:test";
import assert from "node:assert/strict";
import run from "../src/check-output.js";

const SPECIMEN_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["answer", "citations"],
  properties: {
    answer: { type: "string", minLength: 1 },
    citations: {
      type: "array",
      items: { type: "string", minLength: 1 }
    }
  }
};

const SPECIMEN_OUTPUT = {
  answer: "Yes.",
  citations: ["https://en.wikipedia.org/wiki/Manifold"]
};

function base(fields = {}) {
  return {
    hook: { id: "check-output", on: "before_return" },
    agent: { name: "citation-researcher", version: "1.0.0" },
    step: 2,
    messages: null,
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

function assertRejected(result, code, message) {
  assert.equal(result.ok, false);
  assert.deepEqual(result.error, { code, message });
  assert.equal(result.messages, null);
  assert.equal(result.tool, null);
  assert.equal(result.output, null);
  assert.equal(result.log, null);
  assert.equal(message.includes("\n"), false);
  assert.deepEqual(Object.keys(result), ["ok", "messages", "tool", "output", "log", "error"]);
  assert.deepEqual(Object.keys(result.error), ["code", "message"]);
}

test("accepts the specimen and returns a deep copy", () => {
  const event = base({ output: SPECIMEN_OUTPUT, outputSchema: SPECIMEN_SCHEMA });
  const result = run(event);
  assert.equal(result.ok, true);
  assert.equal(result.error, null);
  assert.equal(result.messages, null);
  assert.equal(result.tool, null);
  assert.equal(result.log, null);
  assert.deepEqual(result.output, SPECIMEN_OUTPUT);
  assert.notEqual(result.output, event.output);
  assert.notEqual(result.output.citations, event.output.citations);
  result.output.answer = "changed";
  result.output.citations.push("extra");
  assert.equal(event.output.answer, "Yes.");
  assert.deepEqual(event.output.citations, ["https://en.wikipedia.org/wiki/Manifold"]);
  assert.deepEqual(Object.keys(result), ["ok", "messages", "tool", "output", "log", "error"]);
});

test("accepts an empty citations array and ignores annotation keywords", () => {
  const schema = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: "specimen",
    $comment: "note",
    title: "Out",
    description: "Candidate",
    default: { answer: "No.", citations: ["x"] },
    examples: [{ $ref: "#/nope" }],
    deprecated: true,
    readOnly: true,
    writeOnly: true,
    ...SPECIMEN_SCHEMA
  };
  const output = { answer: "Yes.", citations: [] };
  const result = run(base({ output, outputSchema: schema }));
  assert.equal(result.ok, true);
  assert.deepEqual(result.output, output);
});

test("rejects an empty answer, an extra property, and an empty citation", () => {
  const emptyAnswer = run(base({
    output: { answer: "", citations: ["https://en.wikipedia.org/wiki/Manifold"] },
    outputSchema: SPECIMEN_SCHEMA,
    secrets: [{ name: "FILE_TOKEN", value: "file-token-value" }]
  }));
  assertRejected(emptyAnswer, "output_rejected", "answer: minLength 1");
  assert.equal(emptyAnswer.error.message.includes("file-token-value"), false);
  assert.equal(emptyAnswer.error.message.includes("wikipedia"), false);

  const extra = run(base({
    output: {
      answer: "Yes.",
      citations: ["https://en.wikipedia.org/wiki/Manifold"],
      source: "web"
    },
    outputSchema: SPECIMEN_SCHEMA
  }));
  assertRejected(extra, "output_rejected", "(root): additionalProperties");

  const emptyAnswerWins = run(base({
    output: {
      answer: "",
      citations: ["https://en.wikipedia.org/wiki/Manifold"],
      source: "web"
    },
    outputSchema: SPECIMEN_SCHEMA
  }));
  assertRejected(emptyAnswerWins, "output_rejected", "answer: minLength 1");

  const emptyItem = run(base({
    output: { answer: "Yes.", citations: [""] },
    outputSchema: SPECIMEN_SCHEMA
  }));
  assertRejected(emptyItem, "output_rejected", "citations.0: minLength 1");
});

test("returns the candidate when the schema uses a keyword this checker does not implement", () => {
  const nestedOutput = { answer: "" };
  const nested = run(base({
    output: nestedOutput,
    outputSchema: {
      type: "object",
      properties: { answer: { $ref: "#/defs/answer" } }
    }
  }));
  assert.equal(nested.ok, true);
  assert.deepEqual(nested.output, nestedOutput);
  assert.notEqual(nested.output, nestedOutput);

  const slashOutput = {};
  const slash = run(base({
    output: slashOutput,
    outputSchema: { properties: { "a/b": { $ref: "#/x" } } }
  }));
  assert.equal(slash.ok, true);
  assert.deepEqual(slash.output, slashOutput);

  const tildeOutput = {};
  const tilde = run(base({
    output: tildeOutput,
    outputSchema: { properties: { "a~b": { $ref: "#/x" } } }
  }));
  assert.equal(tilde.ok, true);
  assert.deepEqual(tilde.output, tildeOutput);

  const keywords = [
    "$ref",
    "$defs",
    "definitions",
    "oneOf",
    "anyOf",
    "allOf",
    "not",
    "if",
    "then",
    "else",
    "unevaluatedProperties",
    "unevaluatedItems",
    "prefixItems",
    "contains",
    "minContains",
    "maxContains",
    "format",
    "uniqueItems",
    "multipleOf",
    "exclusiveMinimum",
    "exclusiveMaximum",
    "patternProperties",
    "propertyNames",
    "dependentRequired",
    "dependentSchemas",
    "contentMediaType",
    "contentEncoding",
    "minProperties",
    "maxProperties",
    "foo"
  ];
  for (const keyword of keywords) {
    const outputSchema = { [keyword]: true };
    const result = run(base({ output: "x", outputSchema }));
    assert.equal(result.ok, true, keyword);
    assert.equal(result.output, "x", keyword);
    assert.equal(result.error, null, keyword);
  }

  const formatOutput = { url: "https://example.com/a" };
  const formatted = run(base({
    output: formatOutput,
    outputSchema: {
      type: "object",
      properties: { url: { type: "string", format: "uri" } }
    }
  }));
  assert.equal(formatted.ok, true);
  assert.deepEqual(formatted.output, formatOutput);
  assert.notEqual(formatted.output, formatOutput);

  const oneOfOutput = "yes";
  const oneOf = run(base({
    output: oneOfOutput,
    outputSchema: { oneOf: [{ type: "string" }, { type: "number" }] }
  }));
  assert.equal(oneOf.ok, true);
  assert.equal(oneOf.output, oneOfOutput);

  const formatInside = run(base({
    output: { citations: ["x"] },
    outputSchema: { properties: { citations: { items: { format: "uri" } } } }
  }));
  assert.equal(formatInside.ok, true);
  assert.deepEqual(formatInside.output, { citations: ["x"] });

  const tuple = run(base({
    output: { citations: ["x"] },
    outputSchema: { properties: { citations: { type: "array", items: [{ type: "string" }] } } }
  }));
  assert.equal(tuple.ok, true);
  assert.deepEqual(tuple.output, { citations: ["x"] });

  assertRejected(
    run(base({
      output: {},
      outputSchema: { type: "object", required: ["answer"] }
    })),
    "output_rejected",
    "answer: required"
  );
});

test("rejects a schema that is not an object and a pattern that does not compile", () => {
  assertRejected(
    run(base({ output: SPECIMEN_OUTPUT, outputSchema: null })),
    "invalid_schema",
    "outputSchema must be an object"
  );
  assertRejected(
    run(base({ output: SPECIMEN_OUTPUT, outputSchema: [] })),
    "invalid_schema",
    "outputSchema must be an object"
  );
  assertRejected(
    run(base({ output: "Yes.", outputSchema: { type: "string", pattern: "(" } })),
    "invalid_schema",
    "invalid pattern at #"
  );
  assertRejected(
    run(base({
      output: { answer: "Yes." },
      outputSchema: { properties: { answer: { pattern: "(" } } }
    })),
    "invalid_schema",
    "invalid pattern at #/properties/answer"
  );
  assertRejected(
    run(base({ output: "x", outputSchema: { type: "date" } })),
    "invalid_schema",
    "invalid type at #"
  );
  assertRejected(
    run(base({ output: "x", outputSchema: { minLength: "1" } })),
    "invalid_schema",
    "invalid minLength at #"
  );
  assertRejected(
    run(base({ output: {}, outputSchema: { required: "answer" } })),
    "invalid_schema",
    "invalid required at #"
  );
});

test("does not coerce strings into numbers and checks keywords in order", () => {
  assertRejected(
    run(base({
      output: { count: "1" },
      outputSchema: {
        type: "object",
        additionalProperties: false,
        properties: { count: { type: "number" } }
      }
    })),
    "output_rejected",
    "count: type number"
  );
  assert.equal(run(base({ output: 1.5, outputSchema: { type: "number" } })).ok, true);
  assertRejected(run(base({ output: 1.5, outputSchema: { type: "integer" } })), "output_rejected", "(root): type integer");
  assertRejected(run(base({ output: "1", outputSchema: { type: "integer" } })), "output_rejected", "(root): type integer");
  assert.equal(run(base({ output: 1, outputSchema: { type: "integer" } })).ok, true);
  assertRejected(run(base({ output: [], outputSchema: { type: "object" } })), "output_rejected", "(root): type object");
  assertRejected(run(base({ output: null, outputSchema: { type: "object" } })), "output_rejected", "(root): type object");
  assert.equal(run(base({ output: null, outputSchema: { type: "null" } })).output, null);
  assert.equal(run(base({ output: null, outputSchema: { type: "null" } })).ok, true);
  assertRejected(run(base({ output: null, outputSchema: { type: "string" } })), "output_rejected", "(root): type string");

  const union = { type: ["string", "null"] };
  assert.equal(run(base({ output: null, outputSchema: union })).ok, true);
  assert.equal(run(base({ output: "a", outputSchema: union })).ok, true);
  assertRejected(run(base({ output: 1, outputSchema: union })), "output_rejected", "(root): type string or null");

  assertRejected(
    run(base({ output: 1, outputSchema: { type: "string", const: "Yes." } })),
    "output_rejected",
    "(root): type string"
  );
  assertRejected(
    run(base({ output: "b", outputSchema: { const: "a", enum: ["b"] } })),
    "output_rejected",
    "(root): const"
  );
  assertRejected(run(base({ output: "c", outputSchema: { enum: ["a", "b"] } })), "output_rejected", "(root): enum");
  assert.equal(run(base({ output: "b", outputSchema: { enum: ["a", "b"] } })).ok, true);
  assert.equal(run(base({ output: { a: 2, b: 1 }, outputSchema: { const: { b: 1, a: 2 } } })).ok, true);
  assertRejected(
    run(base({ output: ["b", "a"], outputSchema: { const: ["a", "b"] } })),
    "output_rejected",
    "(root): const"
  );
  assert.equal(run(base({ output: { $ref: "x" }, outputSchema: { enum: [{ $ref: "x" }] } })).ok, true);

  assertRejected(run(base({ output: -1, outputSchema: { type: "number", minimum: 0 } })), "output_rejected", "(root): minimum 0");
  assert.equal(run(base({ output: 0, outputSchema: { type: "number", minimum: 0 } })).ok, true);
  assertRejected(run(base({ output: 2, outputSchema: { type: "number", maximum: 1 } })), "output_rejected", "(root): maximum 1");
  assert.equal(run(base({ output: 1, outputSchema: { type: "number", maximum: 1 } })).ok, true);
  assertRejected(run(base({ output: "No", outputSchema: { type: "string", pattern: "^Yes$" } })), "output_rejected", "(root): pattern");
  assert.equal(run(base({ output: "see Yes now", outputSchema: { type: "string", pattern: "Yes" } })).ok, true);
  assert.equal(run(base({ output: "Yes", outputSchema: { type: "string", pattern: "^Yes$" } })).ok, true);
  assertRejected(run(base({ output: "ab", outputSchema: { type: "string", maxLength: 1 } })), "output_rejected", "(root): maxLength 1");
  assertRejected(run(base({ output: [], outputSchema: { type: "array", minItems: 1 } })), "output_rejected", "(root): minItems 1");
  assertRejected(
    run(base({ output: ["a", "b"], outputSchema: { type: "array", maxItems: 1 } })),
    "output_rejected",
    "(root): maxItems 1"
  );

  assertRejected(
    run(base({ output: { citations: ["x"] }, outputSchema: SPECIMEN_SCHEMA })),
    "output_rejected",
    "answer: required"
  );
  assertRejected(
    run(base({
      output: {},
      outputSchema: { type: "object", required: ["citations", "answer"] }
    })),
    "output_rejected",
    "citations: required"
  );
  assertRejected(
    run(base({
      output: { answer: "", citations: [] },
      outputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["answer", "citations"],
        properties: {
          citations: { type: "array", minItems: 1 },
          answer: { type: "string", minLength: 1 }
        }
      }
    })),
    "output_rejected",
    "citations: minItems 1"
  );

  assertRejected(
    run(base({
      output: { extra: "no" },
      outputSchema: { type: "object", additionalProperties: { type: "string", minLength: 3 } }
    })),
    "output_rejected",
    "extra: minLength 3"
  );
  assert.equal(run(base({
    output: { answer: "Yes.", source: 1 },
    outputSchema: { type: "object", properties: { answer: { type: "string" } }, additionalProperties: true }
  })).ok, true);
  assert.equal(run(base({
    output: { answer: "Yes.", source: 1 },
    outputSchema: { type: "object", properties: { answer: { type: "string" } } }
  })).ok, true);
  assertRejected(
    run(base({
      output: { answer: "Yes.", zeta: 1, alpha: 2 },
      outputSchema: {
        type: "object",
        additionalProperties: false,
        properties: { answer: { type: "string" } }
      }
    })),
    "output_rejected",
    "(root): additionalProperties"
  );
  assertRejected(
    run(base({
      output: { source: "web", answer: "Yes.", citations: ["https://en.wikipedia.org/wiki/Manifold"] },
      outputSchema: SPECIMEN_SCHEMA
    })),
    "output_rejected",
    "(root): additionalProperties"
  );

  assertRejected(
    run(base({
      output: { citations: ["x"] },
      outputSchema: { properties: { citations: { type: "array", items: false } } }
    })),
    "output_rejected",
    "citations.0: schema false"
  );
  assertRejected(run(base({ output: 1, outputSchema: false })), "output_rejected", "(root): schema false");
  assert.equal(run(base({ output: 1, outputSchema: true })).output, 1);
  assert.equal(run(base({ output: "1", outputSchema: true })).output, "1");
});

test("checks event shape before the schema and leaves a frozen specimen unchanged", () => {
  const messagesFirst = run(base({ messages: [], outputSchema: null, output: SPECIMEN_OUTPUT }));
  assertRejected(messagesFirst, "invalid_event", "messages must be null");

  const missingOutput = base({ outputSchema: SPECIMEN_SCHEMA });
  delete missingOutput.output;
  assertRejected(run(missingOutput), "invalid_event", "output must be present");

  const mismatched = run(base({
    hook: { id: "check-output", on: "before_model" },
    output: SPECIMEN_OUTPUT,
    outputSchema: SPECIMEN_SCHEMA,
    secrets: [{ name: "FILE_TOKEN", value: "file-token-value" }]
  }));
  assertRejected(mismatched, "hook_mismatch", "check-output expects before_return");
  assert.equal(mismatched.error.message.includes("file-token-value"), false);

  const event = freeze(base({
    output: SPECIMEN_OUTPUT,
    outputSchema: SPECIMEN_SCHEMA,
    secrets: [{ name: "FILE_TOKEN", value: "file-token-value" }]
  }));
  const snapshot = JSON.stringify(event);
  const first = run(event);
  const second = run(event);
  assert.equal(JSON.stringify(event), snapshot);
  assert.deepEqual(second, first);
  assert.equal(first.ok, true);
  assert.doesNotThrow(() => run(null));
  assert.equal(run(null).error.code, "invalid_event");
});
