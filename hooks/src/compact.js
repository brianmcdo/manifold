import { COMPACTED_TOOL_RESULT, LIMITS } from "./constants.js";
import { redactValue } from "./redact.js";
import {
  deepCopy,
  expectHook,
  failResult,
  okResult,
  requireNull,
  validateCommon,
  validateMessages
} from "./event.js";

/**
 * @param {object} message
 * @param {string} toolCallId
 * @returns {boolean}
 */
function assistantHasCall(message, toolCallId) {
  if (message.role !== "assistant") return false;
  for (const call of message.toolCalls) {
    if (call && call.id === toolCallId) return true;
  }
  return false;
}

/**
 * System messages, the first user message, the last message, and the
 * assistant that issued a final tool result stay even when the transcript
 * remains over the limit.
 * @param {object[]} messages
 * @returns {Set<number>}
 */
function protectedIndexes(messages) {
  const keep = new Set();
  if (messages.length === 0) return keep;
  let firstUser = -1;
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    if (message.role === "system") keep.add(index);
    if (firstUser === -1 && message.role === "user") {
      firstUser = index;
      keep.add(index);
    }
  }
  const last = messages.length - 1;
  keep.add(last);
  const lastMessage = messages[last];
  if (lastMessage.role === "tool") {
    for (let index = 0; index < last; index += 1) {
      if (assistantHasCall(messages[index], lastMessage.toolCallId)) keep.add(index);
    }
  }
  return keep;
}

/**
 * An assistant tool call and the tool results it requested are one turn.
 * @param {object[]} messages
 * @param {number} index
 * @returns {Set<number>}
 */
function turnIndexes(messages, index) {
  const indexes = new Set([index]);
  const message = messages[index];
  const assistantIndexes = [];
  if (message.role === "assistant") assistantIndexes.push(index);
  if (message.role === "tool") {
    for (let other = 0; other < messages.length; other += 1) {
      if (assistantHasCall(messages[other], message.toolCallId)) assistantIndexes.push(other);
    }
  }
  for (const assistantIndex of assistantIndexes) {
    indexes.add(assistantIndex);
    for (let other = 0; other < messages.length; other += 1) {
      const candidate = messages[other];
      if (candidate.role !== "tool") continue;
      if (assistantHasCall(messages[assistantIndex], candidate.toolCallId)) indexes.add(other);
    }
  }
  return indexes;
}

/**
 * @param {object[]} messages
 * @returns {boolean}
 */
function dropEarliestTurn(messages) {
  const keep = protectedIndexes(messages);
  for (let index = 0; index < messages.length; index += 1) {
    if (keep.has(index)) continue;
    const turn = turnIndexes(messages, index);
    let blocked = false;
    for (const member of turn) {
      if (keep.has(member)) blocked = true;
    }
    if (blocked) continue;
    const sorted = [...turn].sort((left, right) => right - left);
    for (const member of sorted) messages.splice(member, 1);
    return true;
  }
  return false;
}

/** @param {HookEvent} event @returns {HookResult} */
export function run(event) {
  const mismatch = expectHook(event, "compact", "before_model");
  if (mismatch) return mismatch;
  const common = validateCommon(event);
  if (common) return failResult("invalid_event", common);
  const messagesProblem = validateMessages(event.messages);
  if (messagesProblem) return failResult("invalid_event", messagesProblem);
  for (const key of ["tool", "output", "outputSchema"]) {
    const problem = requireNull(event, key);
    if (problem) return failResult("invalid_event", problem);
  }

  const messages = deepCopy(event.messages);
  for (const message of messages) {
    if (message.role === "tool" && message.content.length > LIMITS.toolResultChars) {
      message.content = COMPACTED_TOOL_RESULT;
    }
  }

  const lastIndex = messages.length - 1;
  for (let index = 0; index < lastIndex; index += 1) {
    const message = messages[index];
    if (message.role !== "assistant") continue;
    for (const call of message.toolCalls) {
      if (JSON.stringify(call.arguments).length > LIMITS.toolArgumentsChars) call.arguments = {};
    }
  }

  while (JSON.stringify(messages).length > LIMITS.transcriptChars) {
    if (!dropEarliestTurn(messages)) break;
  }

  for (const message of messages) {
    message.content = redactValue(message.content, event.secrets);
    for (const call of message.toolCalls) {
      call.arguments = redactValue(call.arguments, event.secrets);
    }
  }

  return okResult({ messages });
}

export default run;
