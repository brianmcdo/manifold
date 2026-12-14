# Registry server

This note locks storage, accounts, publish checks, the HTTP API, and tarball inspection for the local registry. One Node process serves that API and the HTML. The web note owns the HTML. The CLI note owns argument parsing, directory walks, extraction, and `registry/data/auth.json`. Both call the routes and functions in section 4.

## 1. What v1 does

A person or an agent can register, log in, and publish an immutable version of an agent or a library. Anyone who can reach the process can search, read a version document, and download the exact gzipped tarball. The first successful publisher owns that package name. Later versions of the same name require the same account. `latest` is computed on read from semver precedence.

Two kinds share one index:

- **Agent.** The archive root contains `manifest.json`. `name` and `version` in that file are the package identity. `name` matches `^[a-z][a-z0-9]*(-[a-z0-9]+)*$`. If `package.json` is also at the root, its `name` and `version` equal the manifest. A tarball with both files is an agent. `citation-researcher` is this kind: `citation-researcher/manifest.json` and `citation-researcher/package.json` both say `citation-researcher` at `1.0.0`.
- **Library.** The archive root contains `package.json` and no `manifest.json`. `name` matches the schema `packageRequirement.name` pattern `^(@?[A-Za-z0-9_.-]+/)?[A-Za-z0-9][A-Za-z0-9_.-]*$`. `@manifold/hooks` at `1.0.0` is this kind. `private: true` in that file does not block this registry.

`dist.integrity` is the SRI string `sha512-<base64>` of the gzipped tarball bytes. The server stores those bytes under the sha512 hex of the same bytes. Downloaders, including the CLI install path, verify the SRI against the bytes they received. That string is what a later manifest pin would store in `package.integrity`. This registry does not write those pins.

Search returns the latest version's `name`, `description`, `version`, `keywords`, and the package `updated` time. An empty query returns the most recently updated packages. The version document for an agent includes the parsed `manifest.json` object so the package page can read `manifest.model.id`, the keys of `manifest.tools`, and each `manifest.hooks[].id`. The citation-researcher manifest's model id is `gpt-4o-mini`, its tool name is `citations`, and its hook ids are `compact`, `redact-secrets`, `log-tool`, and `check-output`.

## 2. What v1 does not do

- npm wire compatibility, and any proxy to `registry.npmjs.org`.
- PyPI, Cargo, Conan, Composer, or a git forge.
- Teaching the bootloader or the runtime to download from this registry, and editing `package.integrity` pins in a manifest.
- Accounts beyond a name and a password. No email, OAuth, organizations, teams, token expiry, or token revocation.
- Unpublish, version reuse, stars, a downloads graph, or a dependents page.
- Malware scanning, signatures beyond the sha512 integrity, or a public multi-tenant deploy.
- A `DELETE`, `PATCH`, or dist-tag write API. `latest` is computed. It is not a stored tag.
- Full manifest schema validation and Ajv. The bootloader already validates manifests. The registry checks identity, the publish body, and archive safety, then stores the manifest object.
- Extraction of the tarball onto a directory. The stored artifact is the original gzip file.
- Reading `registry/data/auth.json`. The server sees the bearer token only in the `Authorization` header.
- Logging passwords, tokens, `Authorization` headers, or request bodies.

## 3. Stack, and why

Plain JavaScript, ESM, Node `>=22.13`, no TypeScript and no compile step. `node:sqlite` `DatabaseSync` is the metadata store. Node 22.13 is the floor because that is the release where `node:sqlite` loads without `--experimental-sqlite`. The import is `import { DatabaseSync } from "node:sqlite"`. Tests run with `node --test` and no extra flag.

One `registry/package.json`, `"type": "module"`, zero dependencies. `node:http`, `node:crypto`, `node:zlib`, `node:fs`, and `node:sqlite` are the platform. A tar package and a semver package would duplicate a small ustar reader and the precedence rules below. Ajv would pull a compile-free dependency into a process that does not validate the manifest schema.

Passwords use `node:crypto` `scryptSync`. Tokens are 32 random bytes. The database stores `sha256` of the token, and compares hashes with `timingSafeEqual`. Tarball bytes are files beside the database, named by the sha512 hex of the gzip bytes. The default data directory is `registry/data`. `MANIFOLD_REGISTRY_DATA` overrides it. The default listen address is `127.0.0.1:4873`.

`DatabaseSync` is synchronous, and so are `scryptSync` and `gunzipSync`. That is acceptable for one local process. Section 8 records the event-loop cost.

The brief's per-request temp directory is the one preferred choice this note replaces. Reading three small root files does not require a directory. `inspectTarball` gunzips into a capped buffer, walks ustar headers, and returns the three root members. The only publish write is `<data>/tarballs/<sha512-hex>.tgz`, the original gzip bytes.

## 4. Exact interfaces other projects rely on (commands, filenames, function signatures, JSON shapes)

Import paths are relative to the registry package. The CLI bin imports them. The web module imports them. Neither imports `registry/src/server.js` except the CLI `serve` path, which calls `listen` and `resolveDataDir`.

| Module | Exports the other notes call |
| --- | --- |
| `registry/src/server.js` | `resolveDataDir`, `listen` |
| `registry/src/http.js` | `handleApi`, `splitRawUrl`, `sendJson` |
| `registry/src/store.js` | `publishPackage`, `searchPackages`, `getPackageDocument`, `getVersionDocument`, `readPublishedTarball`, `jsonEqual` |
| `registry/src/tarball.js` | `packUstar`, `inspectTarball`, `sriSha512`, `sha512Hex`, `tarballFilePath` |
| `registry/src/auth.js` | `createUser`, `loginUser`, `authenticate` |
| `registry/src/names.js` | `parsePackageName`, `encodePackageName`, `tarballFilename`, `isAgentName`, `isLibraryName`, `isUserName` |
| `registry/src/semver.js` | `isSemver`, `isPrerelease`, `compareSemver`, `chooseLatest`, `sortVersionsNewestFirst` |
| `registry/src/db.js` | `openDatabase` |
| `registry/src/errors.js` | `RegistryError` |
| `registry/src/limits.js` | `LIMITS`, `SCRYPT_PARAMS` |

`RegistryError` has `message` (the client string) and `status` (the HTTP status). `name` is `"RegistryError"`. Expected failures throw it. `handleApi` catches it and sends `{ "error": "<message>" }`. Any other throw on an API request becomes `500` `{ "error": "internal error" }`. stderr receives `registry: <err.code or err.name>` and nothing from the request.

### 4.1 Data directory

`resolveDataDir(explicit)`:

1. If `explicit` is a non-empty string, `path.resolve(explicit)`.
2. Else if `process.env.MANIFOLD_REGISTRY_DATA` is a non-empty string, `path.resolve` of that value.
3. Else `path.join(registryRoot, "data")`. `registryRoot` is `fileURLToPath(new URL("..", import.meta.url))` from `registry/src/server.js`, the directory that contains `registry/package.json`.

`listen` does not read the environment. The CLI calls `resolveDataDir` and passes the result.

Layout, created by `openDatabase(dataDir)`:

```text
<dataDir>/registry.sqlite
<dataDir>/registry.sqlite-wal
<dataDir>/registry.sqlite-shm
<dataDir>/tarballs/<128 lowercase hex chars>.tgz
```

`openDatabase` resolves `dataDir`, refuses it with `Error` code `ERR_SYMLINK` and message `data directory must not be a symlink` when `lstat` says the leaf is a symlink, and does the same for `tarballs`. It creates both directories at mode `0700`, opens `DatabaseSync`, then `chmod` of the sqlite file to `0600`. `close()` calls `db.close()`.

On every open:

```sql
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
```

`SCHEMA_SQL`, executed once when `sqlite_master` has no `users` table:

```sql
CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  password_salt BLOB NOT NULL,
  password_hash BLOB NOT NULL,
  scrypt_n INTEGER NOT NULL,
  scrypt_r INTEGER NOT NULL,
  scrypt_p INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE tokens (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  token_hash BLOB NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);

CREATE TABLE packages (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  owner_id INTEGER NOT NULL REFERENCES users(id),
  agent INTEGER NOT NULL CHECK (agent IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE versions (
  id INTEGER PRIMARY KEY,
  package_id INTEGER NOT NULL REFERENCES packages(id),
  version TEXT NOT NULL,
  description TEXT NOT NULL,
  author TEXT NOT NULL,
  license TEXT NOT NULL,
  keywords TEXT NOT NULL,
  readme TEXT NOT NULL,
  manifest TEXT,
  integrity TEXT NOT NULL,
  sha512_hex TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (package_id, version)
);
```

`keywords` is a JSON array. `manifest` is a JSON object, or NULL for a library. `integrity` is the SRI string. `sha512_hex` is 128 lowercase hex characters. `created_at` and `updated_at` are `new Date().toISOString()` (`YYYY-MM-DDTHH:mm:ss.sssZ`). `StatementSync.run().lastInsertRowid` is coerced with `Number()` before it is kept in JavaScript.

A unique violation is `code === "ERR_SQLITE_ERROR"` and `errcode === 2067`. User insert maps that to `409` `user exists`. Version insert maps it to `409` `version exists`. Publish still checks those cases before insert, inside `BEGIN IMMEDIATE`.

Tarball writes use flag `wx` and mode `0600` to `<hex>.tgz.partial`, then `renameSync` to `<hex>.tgz`. If the final file already exists, the partial is removed and the existing file is kept. The hex is the content address, so the bytes match. Orphan files from a rolled-back insert are left in place. There is no sweep.

`tarballFilePath(dataDir, sha512Hex)` joins `tarballs/<hex>.tgz` only when `sha512Hex` matches `^[0-9a-f]{128}$`. Any other string throws `RegistryError` `400` `invalid integrity`.

### 4.2 Accounts

`SCRYPT_PARAMS` is `{ N: 16384, r: 8, p: 1, keylen: 32, maxmem: 32 * 1024 * 1024 }`. The salt is `randomBytes(16)`. The hash is `scryptSync(password, salt, 32, SCRYPT_PARAMS)`. Rows store `N`, `r`, and `p` so a later parameter change can still read old rows. v1 writes the constants above.

`createUser(db, { name, password })` returns `{ name }`. `loginUser(db, { name, password })` returns `{ token, name }`. `authenticate(db, authorizationHeader)` returns `{ id, name }`. Failures throw `RegistryError`.

User name: string matching `^[a-z][a-z0-9]*(-[a-z0-9]+)*$`, length 1 through 64. `manifold` is valid. Password: string whose UTF-16 length is 8 through 128. The token is `randomBytes(32).toString("base64url")`, 43 characters from `[A-Za-z0-9_-]`. `token_hash` is `createHash("sha256").update(token, "utf8").digest()`, a 32-byte blob. The token string is not stored.

`authenticate` accepts only a header matching `/^Bearer [A-Za-z0-9_-]{43}$/`. The scheme is case-sensitive. Lookup is `SELECT user_id, token_hash FROM tokens WHERE token_hash = ?`. The stored blob is then compared with `timingSafeEqual`. A miss compares the computed hash with a fixed 32-byte module value, also through `timingSafeEqual`, and throws `401` `authentication required`. `loginUser` runs `scryptSync` against the row's salt, or against a module-level 16-byte salt when the user is absent, then `timingSafeEqual`. Unknown user and wrong password both throw `401` `invalid login`.

Each successful login inserts a new token row. Older tokens stay valid. There is no logout route.

### 4.3 Names, semver, and latest

```javascript
export const AGENT_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
export const LIBRARY_NAME = /^(@?[A-Za-z0-9_.-]+\/)?[A-Za-z0-9][A-Za-z0-9_.-]*$/;
export const USER_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
```

`LIMITS.nameMax` is 214. `isLibraryName` requires a full-string `LIBRARY_NAME` match, length at most 214, and `name.includes("..") === false`. `isAgentName` requires `AGENT_NAME`, the same length cap, and no `..`. Every agent name is also a library name. `@manifold/hooks` is a library name and not an agent name. The schema pattern allows `foo..bar`; `isLibraryName` rejects it because archive and URL checks reject `..`.

`encodePackageName(name)` replaces each `/` with `%2F` and leaves `@` as itself. `encodePackageName("@manifold/hooks")` is `@manifold%2Fhooks`.

`parsePackageName(rawSegment)` throws `400` `invalid name` unless all of these hold:

1. `rawSegment` is a string of length 1 through 512 and contains no raw `/`.
2. The case-insensitive count of `%2f` in `rawSegment` is 0 or 1.
3. `decodeURIComponent(rawSegment)` succeeds.
4. The decoded string contains no `%`, no `\`, and no `..`.
5. Splitting the decoded string on `/` yields one or two segments, and none of those segments is `""`, `"."`, or `".."`.
6. `isLibraryName` accepts the decoded string.

`isSemver(version)` accepts the schema pattern and then applies SemVer 2.0.0 identifier rules:

```text
^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$
```

The version string is at most 256 characters. Prerelease and build are split on `.`. An empty identifier is rejected. A prerelease identifier that is all digits and has a leading zero is rejected (`1.0.0-01`). Build identifiers may contain leading zeros. `compareSemver(a, b)` returns `-1`, `0`, or `1` by SemVer 2.0.0 precedence: major, minor, patch as integers; a prerelease is lower than the same triple without one; numeric identifiers compare by digit length then lexicographically (no `Number()`, so long digit strings stay exact); numeric identifiers are lower than non-numeric; non-numeric identifiers compare by raw code unit order; a longer prerelease list is higher when the shared prefix is equal. Build metadata is ignored, so `compareSemver("1.0.0+build", "1.0.0")` is `0`. `isPrerelease` is true when the version with its `+build` suffix removed contains `-`.

`chooseLatest(records)` takes `{ version, created_at }[]`. If every record is a prerelease, all of them are eligible. Otherwise prereleases are dropped. Among eligible records, the greatest `compareSemver` wins. A `0` result keeps the record with the earlier `created_at`, so the first published build-metadata twin stays `latest`.

`sortVersionsNewestFirst(records)` orders by `compareSemver` descending. Precedence ties put the later `created_at` first.

`GET` of the word `latest` runs `chooseLatest` and returns the concrete version string in the document. The word `latest` is not a stored version and is not a tarball filename.

### 4.4 Tarball inspection

`sriSha512(bytes)` returns `` `sha512-${createHash("sha512").update(bytes).digest("base64")}` ``. That is standard base64 with padding. `sha512Hex(bytes)` returns `digest("hex")`, 128 lowercase characters.

`inspectTarball(gzipBytes)` returns:

```javascript
{
  "package.json": Buffer | null,
  "manifest.json": Buffer | null,
  "README.md": Buffer | null
}
```

Limits, all exclusive upper bounds (`length > limit` fails):

| Check | Limit | Status | Error |
| --- | --- | --- | --- |
| gzip byte length | `20 * 1024 * 1024` (20971520) | 413 | `tarball too large` |
| `gunzipSync` `maxOutputLength` | `64 * 1024 * 1024` | 413 | `tarball too large` |
| one of the three root files | `1 * 1024 * 1024` | 413 | `tarball too large` |
| ustar entry count, directories included | 4096 | 400 | `invalid tarball` |

The first two bytes must be `0x1f` `0x8b`. `gunzipSync` `ERR_BUFFER_TOO_LARGE` maps to `413` `tarball too large`. Any other gunzip failure maps to `400` `invalid tarball`.

The uncompressed buffer is ustar. Each header is 512 bytes. The name is the prefix field (bytes 345–499) and the name field (bytes 0–99), joined with `/` when the prefix is non-empty. Both fields are NUL-terminated unless they occupy the whole field. Bytes must be valid UTF-8. Checksum: sum the 512 header bytes as unsigned 8-bit values with bytes 148–155 treated as `0x20`, and compare to the octal integer in the checksum field. Magic bytes 257–261 are `ustar`. Byte 262 is NUL or space. The size field is an octal integer. File payload follows, padded to a multiple of 512. The archive ends at the first all-zero header. A bad checksum, a truncated payload, a duplicate full name, or a non-ustar magic is `400` `invalid tarball`.

Typeflag byte 156:

| Typeflag | Result |
| --- | --- |
| `'0'` or `'\0'` | regular file |
| `'5'` | directory, size must be 0 |
| `'1'` or `'2'` | link, `400` `unsafe tarball entry` |
| anything else, including pax `'x'` / `'g'` and GNU `'L'` / `'K'` | `400` `unsafe tarball entry` |

After an optional single `./` prefix is stripped, the full name is rejected with `400` `unsafe tarball entry` when it starts with `/`, contains `\`, contains `:`, or any `/` segment is `""`, `"."`, or `".."`. That includes `../escape`, `/tmp/escape`, and a prefix field of `..`. The server does not follow links because it never creates a link entry and does not touch the filesystem while walking.

Root identity is the full name with no remaining `/`:

- `manifest.json`
- `package.json`
- `README.md`

`package/manifest.json` is not an identity file. `readme.md` is not `README.md`. Other safe entries stay inside the gzip and are not indexed. The three root files are decoded with `new TextDecoder("utf-8", { fatal: true })`. Invalid UTF-8 is `400` `invalid tarball`.

`packUstar(entries)` is the writer the CLI uses after it walks a directory. Each entry is `{ name: string, bytes?: Buffer }`. A name ending in `/` is a directory (`typeflag` `'5'`) and has no bytes. Any other entry is a regular file (`typeflag` `'0'`) whose `bytes` is a `Buffer`. Names use `/`, and `packUstar` applies the same rejection rules as `inspectTarball` (`400` `unsafe tarball entry`). A name that does not fit the ustar name field (100 bytes) plus prefix field (155 bytes), split on a `/`, throws `400` `invalid tarball`. Mode is `0644` for files and `0755` for directories. uid, gid, and mtime are 0. Magic is `ustar\0`, version `00`. The archive ends with two 512-byte zero blocks. The return value is `gzipSync(tarBytes, { level: 9 })`. `packUstar` does not read the filesystem.

The CLI walker uses `lstat`, refuses a symlink, and passes regular-file bytes to `packUstar`. `npm pack` is the wrong writer: it prefixes `package/` and may emit pax headers, which `inspectTarball` rejects.

`tarballFilename(name, version)` uses the segment after the only `/`, or the whole name when there is no `/`, then `-${version}.tgz`. `@manifold/hooks` at `1.0.0` is `hooks-1.0.0.tgz`. `citation-researcher` at `1.0.0` is `citation-researcher-1.0.0.tgz`.

### 4.5 Publish checks

`publishPackage(db, dataDir, user, urlName, body)` returns the version document. `user` is `{ id, name }` from `authenticate`. `urlName` is the decoded path name. `body` is the parsed JSON object. The function throws `RegistryError` for every rejection below. The HTTP layer has already parsed the URL name and authenticated.

Checks run in this order. The first failure is the response.

1. **Body shape.** Required keys, in order: `name`, `version`, `description`, `author`, `license`, `keywords`, `readme`, `agent`, `dist`. Unknown top-level keys are reported first, in insertion order: `400` `unknown field <key>`. Then the first missing required key: `400` `missing field <key>`. `dist` must be a plain object: otherwise `400` `invalid field dist`. Unknown `dist` keys: `400` `unknown field dist.<key>`. Missing `dist.integrity` or `dist.tarball`: `400` `missing field dist.integrity` or `missing field dist.tarball`.
2. **`agent`.** Not a boolean: `400` `invalid field agent`. `true` and `manifest` absent: `400` `missing field manifest`. `false` and `manifest` present (including `null`): `400` `manifest not allowed`. `true` and `manifest` not a plain object: `400` `invalid field manifest`.
3. **Claimed name and version.** When `agent` is true, `isAgentName(body.name)` must hold. When `agent` is false, `isLibraryName(body.name)` must hold. Failure: `400` `invalid name`. `body.name !== urlName`: `400` `name mismatch`. `isSemver(body.version)` must hold: otherwise `400` `invalid version`.
4. **Text fields.** `description`, `author`, and `license` are strings of length 1 through 4096 with every code unit at least U+0020. Otherwise `400` `invalid field <name>`. `keywords` is an array of at most 16 unique strings, each matching `^[a-z0-9][a-z0-9-]{0,31}$`. Otherwise `400` `invalid field keywords`. `readme` is a string whose UTF-8 byte length is at most `1 * 1024 * 1024`. Otherwise `400` `invalid field readme`. These three identity strings are the registry record. They are not compared to `manifest.json` or to other `package.json` fields. The brief's sample description can differ from `citation-researcher/manifest.json`.
5. **Integrity format.** `dist.integrity` matches `^sha512-[A-Za-z0-9+/]+={0,2}$` and the base64 payload decodes to 64 bytes. Otherwise `400` `invalid integrity`.
6. **Tarball encoding.** `dist.tarball` matches `^[A-Za-z0-9+/]+={0,2}$` and its length is a multiple of 4. Otherwise `400` `invalid tarball`. Decoded length greater than `20 * 1024 * 1024`: `413` `tarball too large`.
7. **Integrity match.** Compute `sriSha512` of the decoded bytes. If the UTF-8 byte lengths differ, or `timingSafeEqual` fails: `400` `integrity mismatch`.
8. **`inspectTarball`.** Its `413` and `400` errors propagate, including `unsafe tarball entry` for `../escape`, an absolute name, or a link entry.
9. **Kind.** `manifest.json` present means the archive is an agent, even when `package.json` is present. `package.json` present and `manifest.json` absent means a library. Neither file: `400` `missing package identity`. The archive kind and `body.agent` disagree: `400` `agent flag mismatch`.
10. **Agent identity.** `manifest.json` parses as a JSON object. Its `name` passes `isAgentName` and equals `body.name`. Its `version` passes `isSemver` and equals `body.version`. Name failures are `400` `invalid name` or `400` `name mismatch`. Version failures are `400` `invalid version` or `400` `version mismatch`. `jsonEqual(body.manifest, parsedManifest)` must hold, with object keys unordered and array order significant. Otherwise `400` `manifest mismatch`. When `package.json` is present it parses as a JSON object whose `name` and `version` strings equal the manifest. Otherwise `400` `package.json does not match manifest`. Only those two `package.json` fields are read.
11. **Library identity.** `package.json` parses as a JSON object. `name` must pass `isLibraryName` and equal `body.name`. `version` must pass `isSemver` and equal `body.version`. The same `invalid name`, `name mismatch`, `invalid version`, and `version mismatch` messages apply.
12. **Readme.** When `README.md` is present, its fatal UTF-8 text must be `===` to `body.readme`. When it is absent, `body.readme` must be `""`. Otherwise `400` `readme mismatch`.
13. **Database, inside `BEGIN IMMEDIATE`.** Select `packages` by `body.name`. A row whose `owner_id` is not `user.id`: `403` `not the owner`. A `versions` row for that package and `body.version`: `409` `version exists`. A row whose `agent` integer differs from the body flag: `409` `package kind mismatch`. The version check comes before the kind check so a second publish of the same version reports `version exists` even if the flag also changed.
14. **Commit.** Write the gzip file, insert the package row on first publish, insert the version row, set `packages.updated_at`, then `COMMIT`. A failure after the file write and before commit leaves the content-addressed file and no new row.

`jsonEqual` compares JSON values: `null`, booleans, numbers with `Object.is`, strings, arrays in order, and objects by key set.

### 4.6 HTTP

`splitRawUrl(rawUrl)` splits on the first `?`, then splits the raw path on `/`, and parses the query with `URLSearchParams`. It does not use the WHATWG `URL.pathname`, because that decoder turns `%2F` into a slash and breaks the scoped-name segment. `req.url` for `PUT /v1/packages/@manifold%2Fhooks` stays one name segment, `@manifold%2Fhooks`.

`assertRawUrl` throws `414` `uri too long` when `req.url` is longer than 4096 characters. `listen` checks that before either handler. `handleApi` checks it as well.

`handleApi(req, res, ctx)` returns a promise of `true` when `segments[1] === "v1"` or the URL was rejected as too long. It returns `false` for every other path and writes nothing. `ctx` is `{ db, dataDir, url }`. `url` is `http://127.0.0.1:<port>` with the bound port. API JSON paths are relative, so clients do not need `url` to build a tarball URL.

JSON responses use `sendJson`: `content-type: application/json; charset=utf-8`, `cache-control: no-store`, `x-content-type-options: nosniff`, and `content-length`. The body is `JSON.stringify` of one object. A matched path with the wrong method is `405` `{ "error": "method not allowed" }` plus an `Allow` header. An unmatched `/v1/...` path is `404` `{ "error": "not found" }`.

Body reads: if `Content-Length` is present and is not a base-10 integer, `400` `invalid content length`. If it is greater than the limit, `413` `body too large` before the stream is consumed. The stream is counted the same way. Auth routes (`POST /v1/users`, `POST /v1/login`) limit the body to `64 * 1024` bytes. Publish limits it to `28 * 1024 * 1024` bytes, which holds the base64 of a 20 MiB gzip plus the JSON around it. `Content-Type` must be `application/json`, optionally with parameter `charset=utf-8` only. Anything else on those three routes is `415` `content type must be application/json`. `JSON.parse` failure, or a value that is not a plain object, is `400` `invalid json`.

| Method and path | Auth | Success |
| --- | --- | --- |
| `POST /v1/users` | no | `201` `{ "name": "<name>" }` |
| `POST /v1/login` | no | `200` `{ "token": "<43 chars>", "name": "<name>" }` |
| `GET /v1/me` | bearer | `200` `{ "name": "<name>" }` |
| `PUT /v1/packages/:name` | bearer, owner | `201` version document |
| `GET /v1/packages?q=` | no | `200` search document |
| `GET /v1/packages/:name` | no | `200` package document |
| `GET /v1/packages/:name/:version` | no | `200` version document |
| `GET /v1/packages/:name/-/:filename` | no | `200` gzip bytes |

`Allow` values: `POST` for the two auth posts, `GET` for `/v1/me` and the collection and the reads, `GET, PUT` for `/v1/packages/:name`.

Auth failures use one message, `authentication required`, status `401`, for a missing header, a malformed header, and an unknown token. Login shape errors (`invalid name`, `missing field password`, `invalid field password`) are `400` before the password check. A well-formed login that does not match is `401` `invalid login`. A duplicate user is `409` `user exists`.

`GET /v1/packages` reads `q` with `URLSearchParams.get("q")`. A missing parameter is `""`. Length above 200 is `400` `invalid query`. The search document is:

```json
{
  "packages": [
    {
      "name": "citation-researcher",
      "description": "Answer a question with citation-backed findings.",
      "version": "1.0.0",
      "keywords": ["agent"],
      "updated": "2026-12-14T00:00:00.000Z"
    }
  ]
}
```

`version` is `chooseLatest`, not the most recently published string. `description` and `keywords` come from that latest version row. `updated` is `packages.updated_at`, the time of the last successful publish. Matching is JavaScript `toLowerCase()` substring on `name`, `description`, and any keyword. `q` of `""` matches every package. Results are the matches in `updated_at DESC, name ASC` order, at most 50. The manifest body is not searched, so `gpt-4o-mini` does not match `citation-researcher`. An empty match list is `200` `{ "packages": [] }`.

Package document, versions newest-first, `document` equal to `GET` of `latest`:

```json
{
  "name": "@manifold/hooks",
  "latest": "1.0.0",
  "versions": ["1.0.0"],
  "document": {}
}
```

Version document key order:

```json
{
  "name": "citation-researcher",
  "version": "1.0.0",
  "description": "Answer a question with citation-backed findings.",
  "author": "manifold",
  "license": "MIT",
  "keywords": ["agent"],
  "readme": "# Citation researcher\n",
  "agent": true,
  "manifest": {
    "name": "citation-researcher",
    "version": "1.0.0",
    "model": { "id": "gpt-4o-mini" }
  },
  "created": "2026-12-14T00:00:00.000Z",
  "dist": {
    "integrity": "sha512-<base64 of the gzip bytes>",
    "tarball": "/v1/packages/citation-researcher/-/citation-researcher-1.0.0.tgz"
  }
}
```

The `manifest` value stored and returned is the whole parsed `manifest.json`, including `tools` and `hooks`. The object above shows identity and `model.id` only so the key order stays visible. A library document has `"agent": false` and omits `manifest`. `dist` has exactly `integrity` and `tarball`. `tarball` is a path, never the base64 body. The scoped path is:

```text
/v1/packages/@manifold%2Fhooks/-/hooks-1.0.0.tgz
```

`+` in a build-metadata version is `%2B` in the filename segment (`encodeURIComponent` on the filename only). `GET` with version `latest` returns the concrete version in `version` and in `dist.tarball`.

Unknown package: `404` `package not found`. Version segment other than `latest` that fails `isSemver`: `400` `invalid version`. Semver that was never published: `404` `version not found`.

Tarball route: decode the filename segment once. A raw `%2f`, a slash, a backslash, or `..` is `400` `invalid tarball name`. The decoded name must equal `tarballFilename(packageName, version)` for an `isSemver` version. Otherwise `400` `invalid tarball name`. A pattern match for a version that is not published is `404` `tarball not found`. Success is the stored gzip bytes, `content-type: application/gzip`, `content-length` set to the byte length, `cache-control: no-store`, `x-content-type-options: nosniff`. The server hashes the file before sending. A missing file or a hash that disagrees with the row is `500` `internal error` and the body is empty.

`readPublishedTarball(db, dataDir, name, filename)` returns that `Buffer` or throws the same `RegistryError`s. `filename` is the decoded filename.

`listen({ dataDir, host, port, handleWeb })` requires `dataDir`, resolves it with `path.resolve`, and opens the database. `host` defaults to `127.0.0.1`. `port` defaults to `4873`. `0` is an ephemeral port. A port that is not an integer from 0 through 65535 throws `Error` before bind. The return value is `{ url, host, port, close }`. `url` is `http://${host}:${boundPort}`. `close` calls `server.closeAllConnections()`, waits for `server.close()`, then `db.close()`. When `handleWeb` is omitted, `listen` loads it with `await import("./web.js")`. When the option is passed, that import does not run.

Request order inside `listen`: `assertRawUrl`, then `handleApi`, then `await handleWeb(req, res, ctx)`. If both return false, `sendJson(res, 404, { error: "not found" })`.

`handleWeb(req, res, ctx)` is the web module's export. It may be sync or async. It returns true after it has sent a response. It owns `GET /`, `GET /package/:name`, `GET /package/:name/:version`, and `GET /publish`. It uses `splitRawUrl` and `parsePackageName` for package names, including `@manifold%2Fhooks` as one segment. It reads pages through `searchPackages`, `getPackageDocument`, and `getVersionDocument` so the HTML and the JSON stay on the same objects. The publish form is same-origin `fetch` of `PUT /v1/packages/<encodePackageName(name)>` with `Content-Type: application/json` and `Authorization: Bearer <token>`. The server does not accept the token in a query string, a cookie, or a form field.

The server adds no summary fields. For an agent page the web note derives:

- model id: `manifest.model.id` when `manifest.model` is an object and `id` is a string
- tool names: `Object.keys(manifest.tools)` when `manifest.tools` is a plain object
- hook ids: each string `id` on the objects in `manifest.hooks`, in array order

The install command string is presentation. The fields it needs are `name` and `version`.

### 4.7 CLI calls

`manifold-registry serve` is the CLI's parser and this module's listener:

```javascript
import { listen, resolveDataDir } from "../src/server.js";

const running = await listen({
  dataDir: resolveDataDir(flags.data),
  host: flags.host,
  port: flags.port
});
```

Omitted flags are `undefined`, so the defaults in `resolveDataDir` and `listen` apply. `serve` does not construct its own `http.Server` and does not call `process.exit` inside `listen`. A bind failure rejects the promise with Node's listen error.

Publish, from the CLI, after the directory walk:

1. `gzipBytes = packUstar(entries)`.
2. `integrity = sriSha512(gzipBytes)`.
3. Read the three root results from `inspectTarball(gzipBytes)`.
4. `PUT` the JSON body to `/v1/packages/<encodePackageName(name)>` with the bearer token. `dist.tarball` is `gzipBytes.toString("base64")`. `dist.integrity` is `integrity`. `agent` follows section 4.4. `manifest` is included only for an agent and is the parsed object. `readme` is the `README.md` text, or `""`.
5. Treat `201` as the version document. The CLI prints what it wants; the server's stdout stays empty.

Install:

1. `GET /v1/packages/<encoded>/<version>` (`version` may be `latest`).
2. `GET` the relative `dist.tarball` path on the same origin.
3. Require `sriSha512(bytes) === dist.integrity`, compared with `timingSafeEqual` on equal-length buffers.
4. Extract with the CLI's own extractor. The server does not extract.

Search is `GET /v1/packages?q=<query>`. View of one version is `GET /v1/packages/<encoded>/<version>`. View of the package is `GET /v1/packages/<encoded>`. `adduser` is `POST /v1/users`. `login` is `POST /v1/login`. The token in the `200` body is the secret the CLI writes to `auth.json`. `GET /v1/me` is the check that a stored token is still accepted.

## 5. Files to create

Server implementation files:

- `registry/package.json`
- `registry/.gitignore` containing `data/`
- `registry/src/limits.js`
- `registry/src/errors.js`
- `registry/src/db.js`
- `registry/src/names.js`
- `registry/src/semver.js`
- `registry/src/auth.js`
- `registry/src/tarball.js`
- `registry/src/store.js`
- `registry/src/http.js`
- `registry/src/server.js`
- `registry/test/semver.test.js`
- `registry/test/tarball.test.js`
- `registry/test/auth.test.js`
- `registry/test/http.test.js`

`registry/src/web.js` and `registry/bin/manifold-registry` belong to the other notes. `package.json` is the one package file:

```json
{
  "name": "@manifold/registry",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "license": "MIT",
  "description": "Local package registry for Manifold agents and libraries.",
  "engines": { "node": ">=22.13" },
  "bin": {
    "manifold-registry": "./bin/manifold-registry"
  },
  "exports": {
    ".": "./src/server.js",
    "./http": "./src/http.js",
    "./store": "./src/store.js",
    "./tarball": "./src/tarball.js",
    "./auth": "./src/auth.js",
    "./names": "./src/names.js",
    "./semver": "./src/semver.js",
    "./db": "./src/db.js"
  },
  "scripts": {
    "test": "node --test"
  }
}
```

There is no `dependencies` field. Tests import relative paths, so they do not need `npm install`. `registry/data/` is created at runtime and is gitignored.

## 6. How it is tested, with the test commands

From the repo root:

```sh
node --test registry/test/semver.test.js registry/test/tarball.test.js registry/test/auth.test.js registry/test/http.test.js
```

The package script runs every test file under `registry/`, including later web and CLI tests:

```sh
npm test --prefix registry
```

Tests use `node:test` and `node:assert/strict`. They bind `127.0.0.1` only, on port `0`. They use `fs.mkdtempSync` under `os.tmpdir()` and never write `registry/data`. They do not call a public host, a model, or Docker. HTTP tests use `fetch` against the `listen` URL and `await close()` in `finally`. `listen` is called with `handleWeb: () => false` so these tests do not import `registry/src/web.js`.

`semver.test.js` covers precedence: `1.0.0-alpha` is below `1.0.0-alpha.1`, `1.0.0-alpha.1` is below `1.0.0-alpha.beta`, `1.0.0-alpha.beta` is below `1.0.0-beta`, `1.0.0-beta` is below `1.0.0-beta.2`, `1.0.0-beta.2` is below `1.0.0-beta.11`, `1.0.0-beta.11` is below `1.0.0-rc.1`, and `1.0.0-rc.1` is below `1.0.0`. `compareSemver("1.0.0+build", "1.0.0")` is `0`. `chooseLatest` of only prereleases returns the higher prerelease. `chooseLatest` of `1.0.0-alpha` and `1.0.0` returns `1.0.0`. `chooseLatest` of `1.9.0` and `1.10.0` returns `1.10.0`. `isSemver("1.0.0-01")` is false. `isSemver("1.0.0")` is true.

`tarball.test.js` builds archives with `packUstar`. It reads root `manifest.json`, `package.json`, and `README.md`, and it treats `package/manifest.json` as a miss (`manifest.json` result `null`). It rejects `../escape`, `/tmp/escape`, typeflag `'2'`, and typeflag `'1'` with `unsafe tarball entry`. A `Buffer.alloc(20 * 1024 * 1024 + 1)` fails with `tarball too large` before gunzip. `packUstar` of a `../escape` entry throws and does not return bytes. The unsafe archives in this file are hand-built ustar headers, gzipped, with a valid checksum and a bad name or typeflag.

`auth.test.js` uses `openDatabase` on a temp directory. It creates `manifold`, rejects a second create with `409` `user exists`, rejects a 7-character password with `400` `invalid field password`, logs in, and authenticates the returned token. A wrong password and an unknown user are `401` `invalid login`. A bad header is `401` `authentication required`. After login, `SELECT token_hash, password_hash, password_salt FROM tokens JOIN users` contains neither the token string nor the password string. `token_hash` equals `sha256` of the token. Two logins leave two usable tokens.

`http.test.js` is the server portion of the v1 bar. It calls `listen({ dataDir, host: "127.0.0.1", port: 0, handleWeb: () => false })`.

1. `POST /v1/users` for `manifold` / `test-password` returns `201`. `POST /v1/login` returns `200` with a 43-character token. `GET /v1/me` with `Authorization: Bearer <token>` returns `{ "name": "manifold" }`.
2. Pack an agent archive whose root is the bytes of `citation-researcher/manifest.json`, the bytes of `citation-researcher/package.json`, and a `README.md` of `# Citation researcher\n`. `PUT /v1/packages/citation-researcher` with `agent: true`, the parsed manifest, description `Answer a question with citation-backed findings.`, author `manifold`, license `MIT`, keywords `["agent"]`, and that readme. Expect `201`, `agent: true`, `manifest.model.id === "gpt-4o-mini"`, and `dist.tarball === "/v1/packages/citation-researcher/-/citation-researcher-1.0.0.tgz"`. `dist` does not contain a base64 tarball.
3. Pack a library archive whose root is the bytes of `hooks/package.json` and a `README.md` whose text equals `body.readme` (the test may read `hooks/README.md`). No `manifest.json`. `PUT /v1/packages/@manifold%2Fhooks` with `agent: false`, name `@manifold/hooks`, version `1.0.0`, description equal to that `package.json` description, license `MIT`, author `manifold`, keywords `["hooks"]`. Expect `201`, `agent: false`, and no `manifest` key. The download path is `/v1/packages/@manifold%2Fhooks/-/hooks-1.0.0.tgz`.
4. `GET /v1/packages?q=` lists both names. `GET /v1/packages?q=citation` lists `citation-researcher`. `GET /v1/packages?q=hooks` lists `@manifold/hooks`. `GET /v1/packages?q=gpt-4o-mini` lists none.
5. `GET` of each `dist.tarball` returns `application/gzip` bytes whose `sriSha512` equals `dist.integrity`.
6. A second `PUT` of `citation-researcher@1.0.0` returns `409` `version exists`.
7. A second user `other` publishing `citation-researcher@1.0.1` returns `403` `not the owner`.
8. The same agent body whose `dist.integrity` is `sriSha512` of a different buffer (valid `sha512-` base64 of 64 bytes, different digest) returns `400` `integrity mismatch`.
9. A gzip whose only entry is `../escape` (typeflag `'0'`, size 0, checksum valid), with a matching integrity, returns `400` `unsafe tarball entry`.

The HTML check (model id on the agent page, package name on the library page) is the web test. Extracting into an empty directory is the CLI test. This HTTP test is the publish, search, download, and rejection bar.

Fixture paths are found by walking parents of `import.meta.url` until `citation-researcher/manifest.json` and `hooks/package.json` exist, so the test does not depend on the process cwd.

## 7. Dependencies on the other registry parts (server, web, CLI)

**Web.** `registry/src/web.js` exports `handleWeb(req, res, ctx)`. `listen` dynamic-imports it only when the caller did not pass `handleWeb`. The module must not import `registry/src/server.js`. It may import `./http.js`, `./names.js`, and `./store.js`. Page data comes from `searchPackages(db, q)`, `getPackageDocument(db, name)`, and `getVersionDocument(db, name, version)`, which return the same objects the GET routes serialize, or `null` when the package or version is missing. `getVersionDocument` throws `400` `invalid version` for a bad version string. The publish form PUTs JSON to the publish route with a bearer token. A plain HTML form cannot set that method or header; the page's script does, on the same origin, so no CORS headers are required. The web note escapes every publisher-supplied value before it enters HTML, including `description`, `readme`, `manifest`, names, and keywords. The server returns JSON and does not escape HTML.

**CLI.** The server does not import the CLI. `serve` calls `resolveDataDir` and `listen` and does not open a second listener. `publish` calls `packUstar`, `inspectTarball`, and `sriSha512`, then the PUT route. `install` uses the GET version route and the tarball route, then verifies `dist.integrity`. `adduser`, `login`, `search`, and `view` are the HTTP routes in section 4.6. The CLI writes `auth.json`; the server never reads it. The CLI refuses symlinks while walking and refuses archive entries that escape `--out` while extracting. Those are CLI behaviors. The server's contribution is rejecting the same class of names at publish time.

**This server on the other two.** Web and CLI can be written against section 4 without waiting for a different route table. Server HTTP tests pass a stub `handleWeb` and do not need `web.js`. `manifold-registry serve` does need `web.js` to export `handleWeb`.

**Outside the registry.** No import from `bootloader/`, `runtime/`, `hooks/`, `citation-researcher/`, or `workflow/`. The HTTP test reads four fixture files as bytes: `citation-researcher/manifest.json`, `citation-researcher/package.json`, `hooks/package.json`, and optionally `hooks/README.md`. Sibling folders remain the stand-in the bootloader uses. Publishing `@manifold/hooks` here does not change that copy.

## 8. Risks

- `scryptSync`, `gunzipSync`, and `DatabaseSync` block the one event loop. A 20 MiB publish stalls HTML and other API calls on that process. That matches a local single-user registry and is a poor fit for a shared host, which v1 does not claim to be.
- A 20 MiB gzip becomes about 28 MiB of JSON. The caps stop larger bodies. They do not stop a client from sending several capped publishes in a row. There is no rate limit.
- `gunzipSync` refuses output above 64 MiB. A gzip that expands to just under that cap is still allocated synchronously.
- Tokens do not expire and cannot be revoked except by deleting `registry.sqlite`. Losing the password means losing the package name. Deleting the data directory is the local reset. There is no admin route.
- `latest` changes when a higher semver is published. Clients that saved the word `latest` and clients that saved `1.0.0` are looking at different pins. Install should pass the concrete version from the document it just fetched if it wants a stable byte check.
- Two versions that differ only by build metadata compare equal. `latest` stays on the earlier publish. The version list shows the later one first. Callers that assume one total order for both will disagree on that pair. The specimen versions are `1.0.0`, with no build metadata.
- Search loads package rows and then version identity columns in JavaScript. That is fine for a local index and is not a public search service.
- `timingSafeEqual` covers the hash compare. The SQLite lookup by primary key is not a constant-time scan of every token.
- Integrity is the hash of the gzip bytes. Unzipping and re-gzipping produces a different digest. Downloaders must hash the bytes on the wire.
- `handleWeb` receives publisher-controlled manifest and readme objects. The API encodes them as JSON. The HTML encoder is the web note's responsibility. A missed escape there is an XSS on a page the publisher can feed.
- `closeAllConnections` drops keep-alive clients. Tests call it on purpose. A future graceful shutdown would need a different close path.
- WAL sidecars are recovered on the next `openDatabase`. A kill during `COMMIT` can leave an orphan `<hex>.tgz` without a row. The next publish of the same bytes reuses the file.
- Implementers who route with `new URL(req.url, "http://127.0.0.1").pathname` will split `@manifold%2Fhooks` into two segments. `splitRawUrl` is the interface that keeps the scope in one segment.
