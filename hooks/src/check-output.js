import { assess } from "./schema.js";
import {
  deepCopy,
  expectHook,
  failResult,
  okResult,
  requireNull,
  requirePresent,
  validateCommon
} from "./event.js";

/**
 * @param {unknown} schema
 * @returns {boolean}
 */
function isSchema(schema) {
  return typeof schema === "boolean" || (schema !== null && typeof schema === "object" && !Array.isArray(schema));
}

/** @param {HookEvent} event @returns {HookResult} */
export function run(event) {
  const mismatch = expectHook(event, "check-output", "before_return");
  if (mismatch) return mismatch;
  const common = validateCommon(event);
  if (common) return failResult("invalid_event", common);
  for (const key of ["messages", "tool"]) {
    const problem = requireNull(event, key);
    if (problem) return failResult("invalid_event", problem);
  }
  const outputProblem = requirePresent(event, "output");
  if (outputProblem) return failResult("invalid_event", outputProblem);
  if (!isSchema(event.outputSchema)) return failResult("invalid_schema", "outputSchema must be an object");

  const problem = assess(event.outputSchema, event.output);
  if (problem) return failResult(problem.code, problem.message);
  return okResult({ output: deepCopy(event.output) });
}

export default run;
