const SPAWN_ENV_KEYS = [
  "PATH",
  "HOME",
  "TMPDIR",
  "TMP",
  "TEMP",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TZ",
  "NODE_PATH",
  "USER",
  "LOGNAME",
  "SHELL"
];

export function childEnv(source = process.env) {
  const env = {};
  for (const key of SPAWN_ENV_KEYS) {
    if (typeof source[key] === "string") env[key] = source[key];
  }
  return env;
}
