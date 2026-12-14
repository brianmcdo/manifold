/**
 * @param {unknown} value
 * @returns {boolean}
 */
function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * @param {unknown} value
 * @returns {unknown}
 */
export function deepCopy(value) {
  if (value === null || typeof value !== "object") return value;
  return JSON.parse(JSON.stringify(value));
}

/**
 * @param {{ messages?: unknown, tool?: unknown, output?: unknown, log?: unknown }} [fields]
 * @returns {HookResult}
 */
export function okResult(fields = {}) {
  return {
    ok: true,
    messages: Object.hasOwn(fields, "messages") ? fields.messages : null,
    tool: Object.hasOwn(fields, "tool") ? fields.tool : null,
    output: Object.hasOwn(fields, "output") ? fields.output : null,
    log: Object.hasOwn(fields, "log") ? fields.log : null,
    error: null
  };
}

/**
 * @param {string} code
 * @param {string} message
 * @returns {HookResult}
 */
export function failResult(code, message) {
  return {
    ok: false,
    messages: null,
    tool: null,
    output: null,
    log: null,
    error: { code, message }
  };
}

/**
 * Mismatch is decided before any other field. A non-object event is
 * `invalid_event` because there is no hook id to compare.
 * @param {unknown} event
 * @param {string} id
 * @param {string} on
 * @returns {HookResult | null}
 */
export function expectHook(event, id, on) {
  if (!isPlainObject(event)) return failResult("invalid_event", "event must be an object");
  const hook = event.hook;
  const idMatches = isPlainObject(hook) && hook.id === id;
  const onMatches = isPlainObject(hook) && hook.on === on;
  if (!idMatches || !onMatches) return failResult("hook_mismatch", `${id} expects ${on}`);
  return null;
}

/**
 * @param {object} event
 * @returns {string | null}
 */
export function validateCommon(event) {
  if (!isPlainObject(event.agent)) return "agent must be an object";
  if (typeof event.agent.name !== "string" || event.agent.name.length === 0) {
    return "agent.name must be a non-empty string";
  }
  if (typeof event.agent.version !== "string" || event.agent.version.length === 0) {
    return "agent.version must be a non-empty string";
  }
  if (!Number.isInteger(event.step) || event.step < 1) return "step must be an integer >= 1";
  return validateSecrets(event.secrets);
}

/**
 * @param {unknown} secrets
 * @returns {string | null}
 */
function validateSecrets(secrets) {
  if (!Array.isArray(secrets)) return "secrets must be an array";
  for (let index = 0; index < secrets.length; index += 1) {
    const entry = secrets[index];
    if (!isPlainObject(entry)) return `secrets.${index} must be an object`;
    if (typeof entry.name !== "string") return `secrets.${index}.name must be a string`;
    if (typeof entry.value !== "string") return `secrets.${index}.value must be a string`;
  }
  return null;
}

const ROLES = new Set(["system", "user", "assistant", "tool"]);

/**
 * @param {unknown} messages
 * @returns {string | null}
 */
export function validateMessages(messages) {
  if (!Array.isArray(messages)) return "messages must be an array";
  for (let index = 0; index < messages.length; index += 1) {
    const problem = validateMessage(messages[index], index);
    if (problem) return problem;
  }
  return null;
}

/**
 * @param {unknown} message
 * @param {number} index
 * @returns {string | null}
 */
function validateMessage(message, index) {
  const path = `messages.${index}`;
  if (!isPlainObject(message)) return `${path} must be an object`;
  if (!ROLES.has(message.role)) return `${path}.role must be system, user, assistant, or tool`;
  if (typeof message.content !== "string") return `${path}.content must be a string`;
  if (message.role === "tool") {
    if (typeof message.toolCallId !== "string" || message.toolCallId.length === 0) {
      return `${path}.toolCallId must be a non-empty string`;
    }
  } else if (message.toolCallId !== null) {
    return `${path}.toolCallId must be null`;
  }
  if (!Array.isArray(message.toolCalls)) return `${path}.toolCalls must be an array`;
  if (message.role !== "assistant") {
    if (message.toolCalls.length !== 0) return `${path}.toolCalls must be empty`;
    return null;
  }
  for (let callIndex = 0; callIndex < message.toolCalls.length; callIndex += 1) {
    const call = message.toolCalls[callIndex];
    const callPath = `${path}.toolCalls.${callIndex}`;
    if (!isPlainObject(call)) return `${callPath} must be an object`;
    if (typeof call.id !== "string" || call.id.length === 0) {
      return `${callPath}.id must be a non-empty string`;
    }
    if (typeof call.name !== "string" || call.name.length === 0) {
      return `${callPath}.name must be a non-empty string`;
    }
    if (!Object.hasOwn(call, "arguments") || call.arguments === undefined) {
      return `${callPath}.arguments must be present`;
    }
  }
  return null;
}

/**
 * @param {unknown} tool
 * @param {"before_tool" | "after_tool"} phase
 * @returns {string | null}
 */
export function validateTool(tool, phase) {
  if (!isPlainObject(tool)) return "tool must be an object";
  if (typeof tool.name !== "string" || tool.name.length === 0) {
    return "tool.name must be a non-empty string";
  }
  if (typeof tool.callId !== "string" || tool.callId.length === 0) {
    return "tool.callId must be a non-empty string";
  }
  if (!Object.hasOwn(tool, "arguments") || tool.arguments === undefined) {
    return "tool.arguments must be present";
  }
  if (phase === "before_tool") {
    if (tool.result !== null) return "tool.result must be null";
    if (tool.isError !== false) return "tool.isError must be false";
    return null;
  }
  if (!Object.hasOwn(tool, "result") || tool.result === undefined) {
    return "tool.result must be present";
  }
  if (typeof tool.isError !== "boolean") return "tool.isError must be a boolean";
  return null;
}

/**
 * @param {object} event
 * @param {string} key
 * @returns {string | null}
 */
export function requireNull(event, key) {
  if (event[key] !== null) return `${key} must be null`;
  return null;
}

/**
 * @param {object} event
 * @param {string} key
 * @returns {string | null}
 */
export function requirePresent(event, key) {
  if (!Object.hasOwn(event, key) || event[key] === undefined) return `${key} must be present`;
  return null;
}
