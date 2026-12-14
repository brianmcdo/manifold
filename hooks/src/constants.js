export const REDACTED = "[REDACTED]";

export const COMPACTED_TOOL_RESULT = "[compacted tool result omitted]";

export const LOG_TRUNCATED = "[log truncated]";

export const HOOK_EVENTS = Object.freeze({
  "compact": "before_model",
  "redact-secrets": "before_tool",
  "log-tool": "after_tool",
  "check-output": "before_return"
});

export const LIMITS = Object.freeze({
  toolResultChars: 2000,
  toolArgumentsChars: 500,
  transcriptChars: 24000,
  logFieldChars: 2000,
  minSecretLength: 8
});
