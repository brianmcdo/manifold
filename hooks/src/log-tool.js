import { LIMITS, LOG_TRUNCATED } from "./constants.js";
import { redactValue } from "./redact.js";
import {
  expectHook,
  failResult,
  okResult,
  requireNull,
  validateCommon,
  validateTool
} from "./event.js";

/**
 * @param {unknown} value
 * @returns {unknown}
 */
function limitField(value) {
  if (JSON.stringify(value).length > LIMITS.logFieldChars) return LOG_TRUNCATED;
  return value;
}

/** @param {HookEvent} event @returns {HookResult} */
export function run(event) {
  const mismatch = expectHook(event, "log-tool", "after_tool");
  if (mismatch) return mismatch;
  const common = validateCommon(event);
  if (common) return failResult("invalid_event", common);
  const messagesProblem = requireNull(event, "messages");
  if (messagesProblem) return failResult("invalid_event", messagesProblem);
  const toolProblem = validateTool(event.tool, "after_tool");
  if (toolProblem) return failResult("invalid_event", toolProblem);
  for (const key of ["output", "outputSchema"]) {
    const problem = requireNull(event, key);
    if (problem) return failResult("invalid_event", problem);
  }

  const log = {
    event: "after_tool",
    hook: "log-tool",
    agent: event.agent.name,
    step: event.step,
    tool: redactValue(event.tool.name, event.secrets),
    callId: redactValue(event.tool.callId, event.secrets),
    ok: event.tool.isError === false,
    arguments: limitField(redactValue(event.tool.arguments, event.secrets)),
    result: limitField(redactValue(event.tool.result, event.secrets))
  };
  return okResult({ log });
}

export default run;
