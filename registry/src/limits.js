export const LIMITS = Object.freeze({
  nameMax: 214,
  rawNameMax: 512,
  userNameMax: 64,
  passwordMin: 8,
  passwordMax: 128,
  textMax: 4096,
  keywordMax: 16,
  readmeBytes: 1 * 1024 * 1024,
  gzipBytes: 20 * 1024 * 1024,
  gunzipBytes: 64 * 1024 * 1024,
  rootFileBytes: 1 * 1024 * 1024,
  entryMax: 4096,
  queryMax: 200,
  searchMax: 50,
  urlMax: 4096,
  authBodyBytes: 64 * 1024,
  publishBodyBytes: 28 * 1024 * 1024,
});

export const SCRYPT_PARAMS = Object.freeze({
  N: 16384,
  r: 8,
  p: 1,
  keylen: 32,
  maxmem: 32 * 1024 * 1024,
});
