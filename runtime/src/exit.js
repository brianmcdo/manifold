export class RuntimeExit extends Error {
  constructor(code, message) {
    super(message);
    this.name = "RuntimeExit";
    this.exitCode = code;
  }
}
