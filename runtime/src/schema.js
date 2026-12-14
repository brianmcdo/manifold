import Ajv2020 from "ajv/dist/2020.js";
import { RuntimeExit } from "./exit.js";

export function createAjv() {
  return new Ajv2020({
    allErrors: true,
    strict: false,
    validateSchema: false
  });
}

export function compileManifestSchema(schema) {
  const ajv = createAjv();
  const copy = structuredClone(schema);
  if (copy && typeof copy === "object" && !Array.isArray(copy)) delete copy.$schema;
  let validate;
  try {
    validate = ajv.compile(copy);
  } catch (err) {
    throw new RuntimeExit(2, `schema compile failed: ${err.message}`);
  }
  return {
    check(value) {
      const ok = validate(value) === true;
      return { ok, message: ok ? "" : ajv.errorsText(validate.errors) };
    }
  };
}
