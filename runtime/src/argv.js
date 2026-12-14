const FLAGS = new Set(["--manifest", "--input", "--model-cmd"]);

export function parseArgv(argv) {
  const out = { manifest: null, input: null, modelCmd: null };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) {
      if (token.startsWith("-")) return { error: `unknown flag ${token}` };
      return { error: `unexpected argument ${token}` };
    }
    const eq = token.indexOf("=");
    let name = token;
    let value;
    if (eq !== -1) {
      name = token.slice(0, eq);
      value = token.slice(eq + 1);
      if (value === "") return { error: `missing value for ${name}` };
    }
    if (!FLAGS.has(name)) return { error: `unknown flag ${name}` };
    if (value === undefined) {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("-")) {
        return { error: `missing value for ${name}` };
      }
      value = next;
      i += 1;
    }
    if (name === "--manifest") out.manifest = value;
    if (name === "--input") out.input = value;
    if (name === "--model-cmd") out.modelCmd = value;
  }
  return out;
}
