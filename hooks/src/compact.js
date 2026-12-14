import { COMPACTED_TOOL_RESULT, LIMITS } from "./constants.js";
import {
  deepCopy,
  expectHook,
  failResult,
  okResult,
  requireNull,
  validateCommon,
  validateMessages
} from "./event.js";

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

  let firstUser = -1;
  for (let index = 0; index < messages.length; index += 1) {
    if (messages[index].role === "user") {
      firstUser = index;
      break;
    }
  }

  while (JSON.stringify(messages).length > LIMITS.transcriptChars) {
    let dropAt = -1;
    for (let index = 0; index < messages.length; index += 1) {
      const message = messages[index];
      const isLast = index === messages.length - 1;
      const isFirstUser = index === firstUser;
      if (message.role === "system" || isFirstUser || isLast) continue;
      dropAt = index;
      break;
    }
    if (dropAt === -1) break;
    messages.splice(dropAt, 1);
    if (firstUser > dropAt) firstUser -= 1;
  }

  return okResult({ messages });
}

export default run;
