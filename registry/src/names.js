import { RegistryError } from "./errors.js";
import { LIMITS } from "./limits.js";

export const AGENT_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
export const LIBRARY_NAME = /^(@?[A-Za-z0-9_.-]+\/)?[A-Za-z0-9][A-Za-z0-9_.-]*$/;
export const USER_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

export function isAgentName(name) {
  return typeof name === "string"
    && name.length >= 1
    && name.length <= LIMITS.nameMax
    && name.includes("..") === false
    && AGENT_NAME.test(name);
}

export function isLibraryName(name) {
  return typeof name === "string"
    && name.length >= 1
    && name.length <= LIMITS.nameMax
    && name.includes("..") === false
    && LIBRARY_NAME.test(name);
}

export function isUserName(name) {
  return typeof name === "string"
    && name.length >= 1
    && name.length <= LIMITS.userNameMax
    && USER_NAME.test(name);
}

export function encodePackageName(name) {
  return name.replaceAll("/", "%2F");
}

export function tarballFilename(name, version) {
  const slash = name.indexOf("/");
  const base = slash === -1 ? name : name.slice(slash + 1);
  return `${base}-${version}.tgz`;
}

export function parsePackageName(rawSegment) {
  if (typeof rawSegment !== "string"
    || rawSegment.length < 1
    || rawSegment.length > LIMITS.rawNameMax
    || rawSegment.includes("/")) {
    throw new RegistryError(400, "invalid name");
  }
  const encodedSlashes = rawSegment.match(/%2f/gi);
  if (encodedSlashes !== null && encodedSlashes.length > 1) {
    throw new RegistryError(400, "invalid name");
  }
  let decoded;
  try {
    decoded = decodeURIComponent(rawSegment);
  } catch {
    throw new RegistryError(400, "invalid name");
  }
  if (decoded.includes("%") || decoded.includes("\\") || decoded.includes("..")) {
    throw new RegistryError(400, "invalid name");
  }
  const parts = decoded.split("/");
  if (parts.length > 2) throw new RegistryError(400, "invalid name");
  for (const part of parts) {
    if (part === "" || part === "." || part === "..") {
      throw new RegistryError(400, "invalid name");
    }
  }
  if (!isLibraryName(decoded)) throw new RegistryError(400, "invalid name");
  return decoded;
}
