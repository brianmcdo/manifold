import { parseArgv } from "./argv.js";
import { RuntimeExit } from "./exit.js";

export async function run(argv, env, io) {
  try {
    const parsed = parseArgv(argv);
    if (parsed.error) throw new RuntimeExit(2, parsed.error);
    const modelCmd = parsed.modelCmd || (env.MANIFOLD_MODEL_CMD ?? "");
    if (!modelCmd) throw new RuntimeExit(2, "model command missing");
    const { runLoop } = await import("./loop.js");
    return await runLoop({
      modelCmd,
      manifestPath: parsed.manifest,
      inputPath: parsed.input,
      env,
      cwd: io.cwd,
      stdin: io.stdin,
      stdout: io.stdout,
      stderr: io.stderr
    });
  } catch (err) {
    const code = err && (err.exitCode === 1 || err.exitCode === 2) ? err.exitCode : 1;
    const message = err && err.message ? err.message : String(err);
    if (message) io.stderr.write(`${message}\n`);
    return code;
  }
}
