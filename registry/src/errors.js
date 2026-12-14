export class RegistryError extends Error {
  constructor(status, message) {
    super(message);
    this.name = "RegistryError";
    this.status = status;
  }
}
