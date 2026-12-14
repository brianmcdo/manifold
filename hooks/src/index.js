import { run as compact } from "./compact.js";
import { run as redactSecrets } from "./redact-secrets.js";
import { run as logTool } from "./log-tool.js";
import { run as checkOutput } from "./check-output.js";

export { REDACTED, HOOK_EVENTS, LIMITS } from "./constants.js";

export const hooks = Object.freeze({
  "compact": compact,
  "redact-secrets": redactSecrets,
  "log-tool": logTool,
  "check-output": checkOutput
});
