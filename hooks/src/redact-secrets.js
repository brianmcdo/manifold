import { redactValue } from "./redact.js";
import {
  deepCopy,
  expectHook,
  failResult,
  okResult,
  requireNull,
  validateCommon,
  validateTool
} from "./event.js";

/** @param {HookEvent} event @returns {HookResult} */
export function run(event) {
  const mismatch = expectHook(event, "redact-secrets", "before_tool");
  if (mismatch) return mismatch;
  const common = validateCommon(event);
  if (common) return failResult("invalid_event", common);
  const messagesProblem = requireNull(event, "messages");
  if (messagesProblem) return failResult("invalid_event", messagesProblem);
  const toolProblem = validateTool(event.tool, "before_tool");
  if (toolProblem) return failResult("invalid_event", toolProblem);
  for (const key of ["output", "outputSchema"]) {
    const problem = requireNull(event, key);
    if (problem) return failResult("invalid_event", problem);
  }

  const tool = deepCopy(event.tool);
  tool.arguments = redactValue(tool.arguments, event.secrets);
  return okResult({ tool });
}

export default run;
