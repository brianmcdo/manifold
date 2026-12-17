const IMPLEMENTED = new Set([
  "type",
  "const",
  "enum",
  "minLength",
  "maxLength",
  "pattern",
  "minimum",
  "maximum",
  "minItems",
  "maxItems",
  "items",
  "required",
  "properties",
  "additionalProperties"
]);

const IGNORED = new Set([
  "$schema",
  "$id",
  "$comment",
  "title",
  "description",
  "default",
  "examples",
  "deprecated",
  "readOnly",
  "writeOnly"
]);

const TYPE_NAMES = new Set(["object", "array", "string", "number", "integer", "boolean", "null"]);

/**
 * @param {unknown} value
 * @returns {boolean}
 */
function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * @param {string} key
 * @returns {string}
 */
function escapePointer(key) {
  return String(key).replaceAll("~", "~0").replaceAll("/", "~1");
}

/**
 * @param {Array<string | number>} segments
 * @returns {string}
 */
function pathLabel(segments) {
  if (segments.length === 0) return "(root)";
  return segments.map((segment) => String(segment)).join(".");
}

/**
 * @param {string} code
 * @param {string} message
 * @returns {{ code: string, message: string }}
 */
function failure(code, message) {
  return { code, message };
}

/**
 * @param {unknown} left
 * @param {unknown} right
 * @returns {boolean}
 */
function jsonEqual(left, right) {
  if (left === right) return true;
  if (typeof left !== "object" || typeof right !== "object" || left === null || right === null) {
    return false;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    for (let index = 0; index < left.length; index += 1) {
      if (!jsonEqual(left[index], right[index])) return false;
    }
    return true;
  }
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  for (const key of leftKeys) {
    if (!Object.hasOwn(right, key) || !jsonEqual(left[key], right[key])) return false;
  }
  return true;
}

/**
 * @param {unknown} value
 * @param {string} name
 * @returns {boolean}
 */
function matchesType(value, name) {
  switch (name) {
    case "object":
      return isPlainObject(value);
    case "array":
      return Array.isArray(value);
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "integer":
      return typeof value === "number" && Number.isFinite(value) && Number.isInteger(value);
    case "boolean":
      return typeof value === "boolean";
    case "null":
      return value === null;
    default:
      return false;
  }
}

/**
 * @param {string | string[]} type
 * @returns {string}
 */
function typeLabel(type) {
  return Array.isArray(type) ? type.join(" or ") : type;
}

/**
 * @param {unknown} schema
 * @param {string} pointer
 * @returns {{ code: string, message: string } | null}
 */
function scan(schema, pointer) {
  if (typeof schema === "boolean") return null;
  if (!isPlainObject(schema)) return failure("invalid_schema", `invalid schema at ${pointer}`);
  for (const key of Object.keys(schema)) {
    if (IGNORED.has(key)) continue;
    if (!IMPLEMENTED.has(key)) return failure("unsupported_schema", `unsupported ${key} at ${pointer}`);
    const problem = scanKeyword(schema[key], key, pointer);
    if (problem) return problem;
  }
  return null;
}

/**
 * @param {unknown} value
 * @param {string} key
 * @param {string} pointer
 * @returns {{ code: string, message: string } | null}
 */
function scanKeyword(value, key, pointer) {
  if (key === "type") return scanType(value, pointer);
  if (key === "pattern") return scanPattern(value, pointer);
  if (key === "items") return scanItems(value, pointer);
  if (key === "properties") return scanProperties(value, pointer);
  if (key === "additionalProperties") return scanAdditional(value, pointer);
  if (key === "enum") {
    if (!Array.isArray(value)) return failure("invalid_schema", `invalid enum at ${pointer}`);
    return null;
  }
  if (key === "required") {
    if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
      return failure("invalid_schema", `invalid required at ${pointer}`);
    }
    return null;
  }
  if (key === "minLength" || key === "maxLength" || key === "minItems" || key === "maxItems") {
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
      return failure("invalid_schema", `invalid ${key} at ${pointer}`);
    }
    return null;
  }
  if (key === "minimum" || key === "maximum") {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      return failure("invalid_schema", `invalid ${key} at ${pointer}`);
    }
    return null;
  }
  return null;
}

/**
 * @param {unknown} value
 * @param {string} pointer
 * @returns {{ code: string, message: string } | null}
 */
function scanType(value, pointer) {
  const names = Array.isArray(value) ? value : [value];
  if (!Array.isArray(value) && typeof value !== "string") {
    return failure("invalid_schema", `invalid type at ${pointer}`);
  }
  if (names.length === 0 || names.some((name) => !TYPE_NAMES.has(name))) {
    return failure("invalid_schema", `invalid type at ${pointer}`);
  }
  return null;
}

/**
 * @param {unknown} value
 * @param {string} pointer
 * @returns {{ code: string, message: string } | null}
 */
function scanPattern(value, pointer) {
  if (typeof value !== "string") return failure("invalid_schema", `invalid pattern at ${pointer}`);
  try {
    new RegExp(value);
  } catch {
    return failure("invalid_schema", `invalid pattern at ${pointer}`);
  }
  return null;
}

/**
 * @param {unknown} value
 * @param {string} pointer
 * @returns {{ code: string, message: string } | null}
 */
function scanItems(value, pointer) {
  if (Array.isArray(value)) return failure("unsupported_schema", `unsupported items at ${pointer}`);
  return scanChild(value, `${pointer}/items`);
}

/**
 * @param {unknown} value
 * @param {string} pointer
 * @returns {{ code: string, message: string } | null}
 */
function scanProperties(value, pointer) {
  if (!isPlainObject(value)) return failure("invalid_schema", `invalid properties at ${pointer}`);
  for (const key of Object.keys(value)) {
    const problem = scanChild(value[key], `${pointer}/properties/${escapePointer(key)}`);
    if (problem) return problem;
  }
  return null;
}

/**
 * @param {unknown} value
 * @param {string} pointer
 * @returns {{ code: string, message: string } | null}
 */
function scanAdditional(value, pointer) {
  if (typeof value === "boolean") return null;
  return scanChild(value, `${pointer}/additionalProperties`);
}

/**
 * @param {unknown} value
 * @param {string} pointer
 * @returns {{ code: string, message: string } | null}
 */
function scanChild(value, pointer) {
  if (typeof value === "boolean") return null;
  if (!isPlainObject(value)) return failure("invalid_schema", `invalid schema at ${pointer}`);
  return scan(value, pointer);
}

/**
 * @param {unknown} schema
 * @param {unknown} value
 * @param {Array<string | number>} segments
 * @returns {{ code: string, message: string } | null}
 */
function judge(schema, value, segments) {
  if (schema === true) return null;
  if (schema === false) return failure("output_rejected", `${pathLabel(segments)}: schema false`);

  if (Object.hasOwn(schema, "type")) {
    const names = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!names.some((name) => matchesType(value, name))) {
      return failure("output_rejected", `${pathLabel(segments)}: type ${typeLabel(schema.type)}`);
    }
  }
  if (Object.hasOwn(schema, "const") && !jsonEqual(value, schema.const)) {
    return failure("output_rejected", `${pathLabel(segments)}: const`);
  }
  if (Object.hasOwn(schema, "enum") && !schema.enum.some((item) => jsonEqual(value, item))) {
    return failure("output_rejected", `${pathLabel(segments)}: enum`);
  }
  if (typeof value === "string") {
    if (Object.hasOwn(schema, "minLength") && value.length < schema.minLength) {
      return failure("output_rejected", `${pathLabel(segments)}: minLength ${schema.minLength}`);
    }
    if (Object.hasOwn(schema, "maxLength") && value.length > schema.maxLength) {
      return failure("output_rejected", `${pathLabel(segments)}: maxLength ${schema.maxLength}`);
    }
    if (Object.hasOwn(schema, "pattern") && !new RegExp(schema.pattern).test(value)) {
      return failure("output_rejected", `${pathLabel(segments)}: pattern`);
    }
  }
  if (typeof value === "number") {
    if (Object.hasOwn(schema, "minimum") && value < schema.minimum) {
      return failure("output_rejected", `${pathLabel(segments)}: minimum ${schema.minimum}`);
    }
    if (Object.hasOwn(schema, "maximum") && value > schema.maximum) {
      return failure("output_rejected", `${pathLabel(segments)}: maximum ${schema.maximum}`);
    }
  }
  if (Array.isArray(value) && Object.hasOwn(schema, "minItems") && value.length < schema.minItems) {
    return failure("output_rejected", `${pathLabel(segments)}: minItems ${schema.minItems}`);
  }
  if (Array.isArray(value) && Object.hasOwn(schema, "maxItems") && value.length > schema.maxItems) {
    return failure("output_rejected", `${pathLabel(segments)}: maxItems ${schema.maxItems}`);
  }
  if (Array.isArray(value) && Object.hasOwn(schema, "items")) {
    for (let index = 0; index < value.length; index += 1) {
      const problem = judge(schema.items, value[index], [...segments, index]);
      if (problem) return problem;
    }
  }
  if (isPlainObject(value)) {
    const properties = isPlainObject(schema.properties) ? schema.properties : {};
    if (Array.isArray(schema.required)) {
      for (const key of schema.required) {
        if (!Object.hasOwn(value, key)) {
          return failure("output_rejected", `${pathLabel([...segments, key])}: required`);
        }
      }
    }
    for (const key of Object.keys(properties)) {
      if (!Object.hasOwn(value, key)) continue;
      const problem = judge(properties[key], value[key], [...segments, key]);
      if (problem) return problem;
    }
    const extras = Object.keys(value).filter((key) => !Object.hasOwn(properties, key));
    if (schema.additionalProperties === false && extras.length > 0) {
      return failure("output_rejected", `${pathLabel(segments)}: additionalProperties`);
    }
    if (isPlainObject(schema.additionalProperties)) {
      for (const key of extras) {
        const problem = judge(schema.additionalProperties, value[key], [...segments, key]);
        if (problem) return problem;
      }
    }
  }
  return null;
}

/**
 * Keywords this checker does not implement are left for the runtime's
 * schema validator. A schema that uses any of them is not judged here.
 * @param {unknown} schema
 * @returns {boolean}
 */
function schemaUsesUnimplemented(schema) {
  if (typeof schema === "boolean" || !isPlainObject(schema)) return false;
  for (const key of Object.keys(schema)) {
    if (IGNORED.has(key)) continue;
    if (!IMPLEMENTED.has(key)) return true;
  }
  if (Array.isArray(schema.items)) return true;
  if (isPlainObject(schema.items) && schemaUsesUnimplemented(schema.items)) return true;
  if (isPlainObject(schema.properties)) {
    for (const child of Object.values(schema.properties)) {
      if (schemaUsesUnimplemented(child)) return true;
    }
  }
  if (isPlainObject(schema.additionalProperties) && schemaUsesUnimplemented(schema.additionalProperties)) {
    return true;
  }
  return false;
}

/**
 * @param {boolean | object} schema
 * @param {unknown} value
 * @returns {{ code: string, message: string } | null}
 */
export function assess(schema, value) {
  if (typeof schema === "boolean") return judge(schema, value, []);
  if (!isPlainObject(schema)) return failure("invalid_schema", "invalid schema at #");
  if (schemaUsesUnimplemented(schema)) return null;
  const problem = scan(schema, "#");
  if (problem) {
    if (problem.code === "unsupported_schema") return null;
    return problem;
  }
  return judge(schema, value, []);
}
