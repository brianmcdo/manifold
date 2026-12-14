# Registry CLI

The CLI publishes, installs, and queries the local registry. The executable is `registry/bin/manifold-registry`. It speaks only the HTTP API in `docs/swarm/02-registry-brief.md`. Pack and extract are local. The server stores the gzip bytes and the index. The web UI does not sit on this path.

One objection to the brief is in section 4, under the auth file. The rest of this note follows the brief.

## 1. What v1 does

A person, or a test, can point the CLI at a server on `127.0.0.1` and do six things:

1. **Serve.** `serve` starts the process that listens for the HTTP API. Default bind is `127.0.0.1:4873`. Default data directory is `<repo>/registry/data`.
2. **Register and log in.** `adduser` calls `POST /v1/users`. `login` calls `POST /v1/login` and writes the bearer token to the auth file in section 4.
3. **Publish an agent directory.** `publish` packs the directory and `PUT`s one version. The identity is `manifest.json` `name` and `version`. The specimen directory is `citation-researcher/`. Its manifest name is `citation-researcher` and its version is `1.0.0`.
4. **Publish a library directory.** `publish` on `hooks/` packs `@manifold/hooks` at `1.0.0`. That directory has `package.json` and no `manifest.json`.
5. **Search and view.** `search` and `view` print one JSON document from the matching GET, then a newline.
6. **Install.** `install` downloads one version, checks `dist.integrity`, and extracts into an empty `--out`. An entry that escapes that directory is refused before any file is written.

`publish` of the real `citation-researcher/` directory packs the `package.json` that is already there. `publish` of a copy of that directory with no `package.json` adds a `package.json` only inside the tarball. Section 4 specifies both byte layouts.

Success of `adduser`, `login`, `publish`, and `install` writes nothing on stdout. Diagnostics go to stderr, one line. A non-zero exit leaves stdout empty, except `serve`, which has already printed its listen line before it stays up.

## 2. What v1 does not do

- npm wire compatibility, and any request to `registry.npmjs.org`.
- A second HTTP API, a tarball-upload URL, or an npm `pack`/`publish` lifecycle (`prepublish`, `prepare`, `install`).
- Honoring `package.json` `private`, `files`, `.npmignore`, or `.gitignore`. Both `@manifold/hooks` and `citation-researcher` are `"private": true`. `publish` still packs them. The `files` array on `hooks/package.json` (`src`, `README.md`) does not drop `test/`.
- Writing `package.json` into the source tree. The synthesized agent file exists only as a tarball entry.
- Schema-validating the manifest with Ajv. The CLI checks the identity fields in section 4 and sends the parsed object through.
- Editing a manifest pin, filling `package.integrity`, or teaching the bootloader to fetch.
- Unpublish, yank, star, or a second owner.
- Following symlinks while packing or extracting, and storing link entries.
- Proxying another registry, PyPI, Cargo, Conan, Composer, or a git forge.
- Logging passwords, tokens, or `Authorization` headers. The token is written to the auth file and sent as a bearer header. It is not written to stdout or stderr.

## 3. Stack, and why

**Node.js `>=22.13`, plain JavaScript, ESM.** One `registry/package.json` with `"type": "module"`. The bin is `registry/bin/manifold-registry` with shebang `#!/usr/bin/env node`, mode `0755`. There is no TypeScript and no compile step. Tests are `node --test`.

**No npm dependencies.** HTTP is global `fetch`. Hashes and the auth-file mode check use `node:crypto`. Gzip uses `node:zlib`. The tarball is ustar written and read in `registry/lib/pack.js`. The packages this CLI packs have paths shorter than 100 bytes, so the ustar name field is enough. `node:sqlite` is the server's store. The CLI does not open it.

**Why ustar in this process.** The integrity string is a hash of the gzip bytes the CLI is about to upload. Pack and extract have to agree on entry names, reject `..` before writing, and refuse symlink entries. A few hundred lines of ustar do that with the same `node:zlib` gzip the server will hash. The gzip call is `zlib.gzipSync(tarBytes, { level: 9, mtime: 0 })`. Every tar `mtime`, `uid`, and `gid` is `0`, so one process packs the same directory to the same bytes.

The shared package engines field is `>=22.13` because the server needs stable `node:sqlite`. The CLI itself uses APIs that exist in that Node.

## 4. Exact interfaces other projects rely on

### Executable

```text
node registry/bin/manifold-registry <command> [positional] [--flag value]
```

`registry/package.json` maps bin name `manifold-registry` to `./bin/manifold-registry`. Tests spawn `process.execPath` with the script path. There are no short flags and no `--flag=value` form. A token `--port=4873` is the unknown flag `--port=4873`. A flag value is the next argv element. A value that starts with `--` is rejected as a missing value. `--` is an unknown flag.

`parseArgs` receives `process.argv` (the `node` path and the script path are `argv[0]` and `argv[1]`).

### Commands and flags

```text
manifold-registry serve [--data <dir>] [--host 127.0.0.1] [--port 4873]
manifold-registry adduser --name <name> --password <password> [--registry <url>]
manifold-registry login --name <name> --password <password> [--registry <url>]
manifold-registry publish [dir] [--registry <url>] [--token <token>]
manifold-registry install <name>@<version> --out <dir> [--registry <url>]
manifold-registry search <text> [--registry <url>]
manifold-registry view <name>[@<version>] [--registry <url>]
```

| Command | Positionals | Required flags | Optional flags |
| --- | --- | --- | --- |
| `serve` | none | none | `--data`, `--host`, `--port` |
| `adduser` | none | `--name`, `--password` | `--registry` |
| `login` | none | `--name`, `--password` | `--registry` |
| `publish` | zero or one directory | none | `--registry`, `--token` |
| `install` | exactly one `<name>@<version>` | `--out` | `--registry` |
| `search` | exactly one text | none | `--registry` |
| `view` | exactly one `<name>` or `<name>@<version>` | none | `--registry` |

Flags and positionals may appear in any order. A second positional exits 2 with `unexpected argument`. An unknown command exits 2 with `unknown command`. No command exits 2 with `missing subcommand`. An unknown flag exits 2 with `unknown flag --<name>`. A missing flag value exits 2 with `missing value for --<name>`.

Empty `--name`, `--password`, `--token`, or search text exits 2 (`--name is required`, `--password is required`, `--token is required`, `search text is required`). `publish` with no directory uses `process.cwd()`.

`--host` defaults to `127.0.0.1`. It must match `^[A-Za-z0-9.]+$`. A colon exits 2 with `invalid --host`. `--port` defaults to `4873`. It is a base-10 integer from 0 through 65535. `0` asks the operating system for a port. Anything else exits 2 with `invalid --port`.

Paths (`--data`, `--out`, the publish directory, `MANIFOLD_REGISTRY_AUTH`) resolve with `path.resolve(process.cwd(), value)`.

### Registry URL

Resolution order:

1. `--registry` when passed.
2. `MANIFOLD_REGISTRY` when set and not empty.
3. `http://127.0.0.1:4873`.

The string is parsed with `new URL`. The protocol is `http:` or `https:`. The URL has no username, no password, no query, and no hash. The path is empty or `/`. One or more trailing slashes are removed. `http://127.0.0.1:4873/` becomes `http://127.0.0.1:4873`. Any other shape exits 2 with `invalid registry URL`, including a bad `MANIFOLD_REGISTRY`.

### Name and version on the command line

`install` requires a version. `view` allows it to be omitted.

| Argv positional | Name | Version |
| --- | --- | --- |
| `citation-researcher@1.0.0` | `citation-researcher` | `1.0.0` |
| `citation-researcher@latest` | `citation-researcher` | `latest` |
| `citation-researcher` | `citation-researcher` | omitted |
| `@manifold/hooks@1.0.0` | `@manifold/hooks` | `1.0.0` |
| `@manifold/hooks` | `@manifold/hooks` | omitted |

A positional that starts with `@` splits at the second `@`. Any other positional splits at the first `@`. An empty version (`citation-researcher@`) exits 2 with `version is required`. `install` with no version exits 2 with `version is required`.

`latest` is sent only as the version path segment. Every other version must match the schema semver before a request:

```text
^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$
```

A version that fails that pattern exits 2 with `invalid version`. The name is checked with the pack rules below before a request. An agent-shaped name uses the manifest pattern. A name that contains `/` or `@` uses the library pattern. `citation-researcher` is an agent name. `@manifold/hooks` is a library name.

### Exit codes

| Code | Stdout | Meaning |
| --- | --- | --- |
| 0 | section "Stdout" | The command finished. `serve` is still running after its listen line. |
| 1 | empty | The registry request failed: connection error, 30s timeout, HTTP status other than the success status for that call, body not the JSON this command requires, or the downloaded gzip bytes do not match `dist.integrity`. |
| 2 | empty | The command line, a local path, or the auth file is unusable. Includes unknown argv, invalid URL, unreadable directory, invalid local JSON, repo root not found, auth file missing, wrong registry, loose mode, or a symlink, and `--out` missing-or-empty check failed. |
| 3 | empty | Pack or extract refused the bytes. Includes a bad name or version inside the package, `package.json` disagreeing with the manifest, a symlink in the source tree, a tarball over 20 MiB, a gzip or tar parse error, a link entry, or an entry that escapes `--out`. |

Stderr is one line and a newline. For an HTTP error whose body is `{ "error": "<message>" }` with a string `error`, that message is the line. Otherwise the line is `HTTP <status>`. A connection failure prints `request failed`. A timeout prints `request timed out`.

Success statuses: `adduser` `201`, `login` `200`, `publish` `201`, `search` `200`, `view` `200`, both install GETs `200`. `fetch` is called with `redirect: "error"`, so a redirect is exit 1.

### Stdout

| Command | Exit 0 stdout |
| --- | --- |
| `serve` | One compact JSON object and a newline, then the process stays in the foreground. |
| `adduser` | Empty. |
| `login` | Empty. The token is in the auth file. |
| `publish` | Empty. |
| `install` | Empty. |
| `search` | `JSON.stringify(body) + "\n"` where `body` is the parsed JSON object from `GET /v1/packages?q=`. |
| `view` | `JSON.stringify(body) + "\n"` where `body` is the parsed JSON object from the GET below. |

`search` requires `body.packages` to be an array. Otherwise exit 1, `bad search response`, stdout empty. `view` requires `body` to be a JSON object. The CLI does not add or remove fields. Key order is the order `JSON.parse` produced.

`serve` listen line, with the port actually bound (this is `4873` when `--port` is omitted, and the assigned port when `--port` is `0`):

```json
{"ok":true,"host":"127.0.0.1","port":4873,"url":"http://127.0.0.1:4873"}
```

`url` has no trailing slash. `host` is the `--host` string. The server `listen` function does not write stdout. The CLI writes this line after `listen` resolves.

### Commands the web page prints

The publish page shows:

```text
manifold-registry publish <dir>
```

The package page install line uses the package name and that version, a single space-separated command:

```text
manifold-registry install citation-researcher@1.0.0 --out <dir>
manifold-registry install @manifold/hooks@1.0.0 --out <dir>
```

### HTTP calls

The CLI calls these routes and no others. Package names put the single `/` in the path as `%2F`. `@` stays `@`. `encodeURIComponent` is not used on the package name, because it would turn `@manifold/hooks` into `%40manifold%2Fhooks`. The brief's path is `/v1/packages/@manifold%2Fhooks`.

Version and filename segments use `encodeURIComponent`. `1.0.0+build.1` is sent as `1.0.0%2Bbuild.1`. The filename `@manifold-hooks-1.0.0.tgz` is sent as `%40manifold-hooks-1.0.0.tgz`. The server percent-decodes each of those segments once.

| CLI | Request | Body |
| --- | --- | --- |
| `adduser` | `POST /v1/users` | `{ "name": "<name>", "password": "<password>" }` |
| `login` | `POST /v1/login` | `{ "name": "<name>", "password": "<password>" }` |
| `publish` | `PUT /v1/packages/<name>` | Publish document below. Header `Authorization: Bearer <token>`. |
| `search` | `GET /v1/packages?q=<encoded text>` | none |
| `view <name>` | `GET /v1/packages/<name>` | none |
| `view <name>@<version>` | `GET /v1/packages/<name>/<version>` | none |
| `install` document | `GET /v1/packages/<name>/<version>` | none |
| `install` bytes | `GET /v1/packages/<name>/-/<filename>` | none |

`Content-Type` on `POST` and `PUT` is `application/json`. No command except `publish` sends `Authorization`. The timeout is 30 seconds.

`login` requires a JSON object with string `token` and string `name`, both non-empty, and `name` equal to `--name`. Otherwise exit 1, `bad login response`, and the auth file is not written.

Publish document, agent, key order fixed:

```json
{
  "name": "citation-researcher",
  "version": "1.0.0",
  "description": "Answer a question with citation-backed findings.",
  "author": "manifold",
  "license": "MIT",
  "keywords": ["agent"],
  "readme": "<bytes of README.md as a string>",
  "agent": true,
  "manifest": {},
  "dist": {
    "integrity": "sha512-<base64>",
    "tarball": "<base64 of the gzip bytes>"
  }
}
```

The description, author, and license in that example are the fields on `citation-researcher/manifest.json`. The brief's sample sentence is not what gets sent. `manifest` is the parsed `manifest.json` object, including `$schema`, `model`, `tools`, and `hooks`. `keywords` is `["agent"]` for this directory because its `package.json` has no `keywords` array.

Library document, same keys, no `manifest` property:

```json
{
  "name": "@manifold/hooks",
  "version": "1.0.0",
  "description": "Pure hooks for the Manifold harness: compact, redact-secrets, log-tool, check-output.",
  "author": "",
  "license": "MIT",
  "keywords": [],
  "readme": "<bytes of hooks/README.md as a string>",
  "agent": false,
  "dist": {
    "integrity": "sha512-<base64>",
    "tarball": "<base64 of the gzip bytes>"
  }
}
```

`author` is `""` because `hooks/package.json` has no `author`. `keywords` is `[]` because that file has no `keywords`.

`dist.integrity` is `sha512-` plus standard base64 (with padding) of SHA-512 over the gzip bytes. `dist.tarball` is standard base64 of those same bytes. The check the server repeats is `sha512-` + `createHash("sha512").update(gzipBytes).digest("base64")`.

`publish` reads the token from `--token` when that flag is passed. Otherwise it reads the auth file. A missing file exits 2 with `not logged in`.

### Install download

`GET` the version document. It is a JSON object. The CLI reads `name`, `version`, and `dist.integrity`. It does not download `dist.tarball` from that document. A base64 field there is ignored.

`dist.integrity` must match `^sha512-[A-Za-z0-9+/]+={0,2}$`. `name` must equal the requested name. When the requested version is not `latest`, `version` must equal it. When the requested version is `latest`, `version` must match the semver pattern. Otherwise exit 1, `bad version document`.

The filename is computed from the document's `name` and `version`, not from the word `latest`:

```text
filename = name.replaceAll("/", "-") + "-" + version + ".tgz"
```

| Package | Filename | GET path |
| --- | --- | --- |
| `citation-researcher@1.0.0` | `citation-researcher-1.0.0.tgz` | `/v1/packages/citation-researcher/-/citation-researcher-1.0.0.tgz` |
| `@manifold/hooks@1.0.0` | `@manifold-hooks-1.0.0.tgz` | `/v1/packages/@manifold%2Fhooks/-/%40manifold-hooks-1.0.0.tgz` |

The response `Content-Type` starts with `application/gzip`. The gzip bytes and the inflated tar are each capped at `20 * 1024 * 1024` bytes (20971520). A larger body exits 3 with `tarball exceeds 20 MiB` and `--out` is unchanged.

Integrity: hash the gzip bytes the same way as publish and compare to `dist.integrity` with `crypto.timingSafeEqual` on the UTF-8 strings (length check first). A mismatch exits 1 with `integrity mismatch` and writes nothing under `--out`.

### Pack layout

The tarball root is the directory root. There is no `package/` prefix. Entry names use `/`, have no leading `./`, and have no trailing slash.

Walk with `lstat`. A symlink exits 3 with `symlink: <relative path>` and nothing is uploaded. The link target is not read and is not stored. Any path segment named `node_modules` or `.git` is skipped, including its children. Other dotfiles are included. Fifos, sockets, and devices exit 3 with `unsupported entry: <relative path>`.

Entries are regular files and directories. Sorted by the raw relative path, compared with `Buffer.compare` on the UTF-8 bytes. A directory path sorts before its children (`src` before `src/index.js`, `redact-secrets.js` before `redact.js` because `-` is before `.`). Directory typeflag is `5`. File typeflag is `0`. A file whose mode has owner-execute (`0o100`) is stored as `0o755`. Every other file is `0o644`. `citation-researcher/fixtures/fake-model` and `citation-researcher/tools/citations/run` are `0o755`. Directories are `0o755`.

Ustar header, 512 bytes: name at 0 length 100, mode at 100, uid at 108, gid at 116, size at 124, mtime at 136, checksum at 148 (eight spaces while summing), typeflag at 156, magic `ustar` at 257, version `00` at 263, prefix at 345 length 155. Numeric fields are octal, terminated by a NUL. Checksum is the unsigned byte sum of the header. Two 512-byte zero blocks end the archive. Paths of 100 bytes or less use an empty prefix. A path that does not fit in name plus prefix exits 3 with `path too long: <relative path>`. The current `hooks/` and `citation-researcher/` trees fit in the name field.

Kind is decided only from regular files at the directory root:

| Root files | Kind |
| --- | --- |
| `manifest.json` present | Agent, even when `package.json` is also present |
| `package.json` present and `manifest.json` absent | Library |
| Neither | Exit 3, `missing manifest.json or package.json` |

A nested `package.json` or `manifest.json` is a normal file. `citation-researcher/fixtures/package.json` and `citation-researcher/tools/citations/package.json` do not choose the name or the version.

Invalid JSON in the root `manifest.json` or root `package.json` exits 2 with `invalid JSON: manifest.json` or `invalid JSON: package.json`. A missing file that was required exits 2 with `unreadable path: <path>`. `README.md` is optional. When it is a regular file, `readme` is its UTF-8 text (`TextDecoder` fatal). Invalid UTF-8 exits 3 with `README.md is not utf-8`. When it is absent, `readme` is `""`. When it is a symlink, pack fails with the symlink rule.

**Agent.** `manifest.json` is a JSON object. `name` matches `^[a-z][a-z0-9]*(-[a-z0-9]+)*$`. `version` matches the semver pattern. `description`, `author`, and `license` are strings of length at least 1. Those five fields are what the publish document sends. Failures exit 3: `manifest name is invalid`, `manifest version is invalid`, `manifest description is required`, `manifest author is required`, `manifest license is required`.

When root `package.json` exists, it is parsed and its `name` and `version` must be `===` to the manifest. Otherwise exit 3, `package.json name disagrees with manifest` or `package.json version disagrees with manifest`. The tarball entry `package.json` is the raw file bytes, not a re-serialization. The real `citation-researcher/package.json` is that file: name `citation-researcher`, version `1.0.0`, plus `private`, `type`, `engines`, and `scripts`. Those extra fields stay. `keywords` for the publish document: if root `package.json` has `keywords` and every element is a string, use that array; if the key is absent, use `["agent"]`; if the key is present and not a string array, exit 3, `package.json keywords`.

**Agent directory with no `package.json`.** The source directory is not modified. The tarball gains one extra entry, name `package.json`, whose bytes are `JSON.stringify(body, null, 2) + "\n"` with this object and this key order:

```json
{
  "name": "<manifest.name>",
  "version": "<manifest.version>",
  "description": "<manifest.description>",
  "author": "<manifest.author>",
  "license": "<manifest.license>",
  "type": "module"
}
```

For a manifest with the citation-researcher identity fields, those bytes are the UTF-8 of:

```json
{
  "name": "citation-researcher",
  "version": "1.0.0",
  "description": "Answer a question with citation-backed findings.",
  "author": "manifold",
  "license": "MIT",
  "type": "module"
}
```

including the trailing newline after the closing brace. `keywords` in the publish document are `["agent"]`. The rest of the tree is packed the same way, including `test/`, `fixtures/`, and `tools/`.

**Library `@manifold/hooks`.** Root `package.json` `name` matches `^(@?[A-Za-z0-9_.-]+/)?[A-Za-z0-9][A-Za-z0-9_.-]*$` and `version` matches semver. Otherwise exit 3, `package name is invalid` or `package version is invalid`. The tarball contains that `package.json` as raw bytes and does not contain a root `manifest.json`. Publish fields come from `package.json`: `description` and `license` are strings or, when absent, `""`. `author` is a string, or the string `name` of an object `{ "name": "<string>" }`, or `""` when absent. `keywords` is a string array or, when absent, `[]`. A present field of the wrong shape exits 3 with `package.json description`, `package.json license`, `package.json author`, or `package.json keywords`. `agent` is `false`. The body has no `manifest` key.

`hooks/` packs these relative paths, in this order, after the directory entries for `src` and `test` which sort immediately before their children:

```text
README.md
package.json
src
src/check-output.js
src/compact.js
src/constants.js
src/event.js
src/index.js
src/log-tool.js
src/redact-secrets.js
src/redact.js
src/schema.js
test
test/check-output.test.js
test/compact.test.js
test/event.test.js
test/index.test.js
test/log-tool.test.js
test/redact-secrets.test.js
```

Every one of those files is mode `0o644` in the archive. `test/` is included. `node_modules` is not in that tree today; if it appears later, it is omitted.

The gzipped buffer must be at most 20 MiB. A larger pack exits 3 with `tarball exceeds 20 MiB` and does not call the server.

### Extract and `--out`

`--out` is checked before the download:

- `lstat` says symlink: exit 2, `out is a symlink`. The target is not used.
- It exists and is not a directory: exit 2, `out is not a directory`.
- It is a directory whose `readdir` is not empty: exit 2, `out is not empty`.
- It is missing, or it is an empty directory: allowed.

The directory is created only after integrity and every tar header have been accepted. If `--out` was missing and a later check fails, it stays missing. If it was an empty directory, it stays empty. No entry is written until the full entry list is accepted.

Inflate with a running cap of 20 MiB. Parse 512-byte headers. A bad checksum exits 3, `bad tar checksum`. Not gzip exits 3, `not a gzip tarball`.

For each entry, refuse before any write under `--out`:

| Entry | Result |
| --- | --- |
| Typeflag `1` or `2` (hard link or symlink) | Exit 3, `link entry: <name>` |
| Any other typeflag except `0`, NUL, and `5` | Exit 3, `unsupported entry: <name>`. This includes pax `x`/`g` and GNU long-name `L`/`K`, so a long name cannot smuggle `..` past the ustar field. |
| Name contains `\`, starts with `/`, or has a segment that is empty, `.`, or `..` | Exit 3, `path escapes --out: <name>` |
| `path.resolve(outReal, ...segments)` is not `outReal` itself and does not start with `outReal + path.sep` | Exit 3, `path escapes --out: <name>` |

`outReal` is `fs.realpathSync` of `--out` after the empty directory exists. The segment check is what refuses `../escape`. The `resolve` prefix check is the same rule applied to the joined path.

**`../escape`.** The header name is the eight characters `../escape`. Segments are `..` and `escape`. The `..` segment fails the table above. The CLI does not `resolve` that name onto a parent directory, does not create `escape` inside or outside `--out`, and does not create a partial tree from earlier entries. Stderr is `path escapes --out: ../escape`. Exit 3. The same exit and the same message are used for `foo/../../escape`, `/tmp/escape`, and `foo//bar`.

On write, each parent is `lstat`'d. A symlink parent exits 3, `symlink in --out: <relative>`, and that file is not opened. Files are opened with `O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW`. Mode is `0o755` when the tar mode has owner-execute, otherwise `0o644`. Setuid and setgid bits are not restored. Directories are created at `0o755`. Extract does not follow a symlink to decide where a file goes.

### Auth file

**Objection.** The brief says `login` writes `registry/data/auth.json` when `--registry` is the default. That leaves `publish` with no token after `login --registry http://127.0.0.1:<ephemeral>`, which is the URL a v1 test gets from `serve --port 0`. **Replacement:** `login` always writes the auth file below, for whatever registry URL it just used. `publish` reads that file when `--token` is omitted. Tests set `MANIFOLD_REGISTRY_AUTH` to a temp path so the repo file is untouched.

Path resolution:

1. `MANIFOLD_REGISTRY_AUTH` when set and not empty, resolved from cwd.
2. Otherwise `<repo>/registry/data/auth.json`.

Repo discovery matches the bootloader: walk upward from `process.cwd()` for a directory that contains `spec/schema/manifest.schema.json`, then walk upward from the directory of `registry/bin/manifold-registry`. If neither finds it, exit 2, `repo root not found`. `serve --data` and `MANIFOLD_REGISTRY_DATA` do not move the auth file.

On a successful `login`, the file contents are `JSON.stringify(obj, null, 2) + "\n"` with key order `registry`, `name`, `token`:

```json
{
  "registry": "http://127.0.0.1:4873",
  "name": "alice",
  "token": "<token from the login response>"
}
```

`registry` is the resolved registry URL. Write by creating a sibling `auth.json.tmp` with mode `0600`, `chmod` `0600`, `rename` over `auth.json`, then `chmod` `0600` again so umask cannot leave group or other bits. If `lstat` of `auth.json` is a symlink, exit 2, `auth file is a symlink`, and do not open it. When this command creates the parent `data` directory, that directory's mode is `0700`. An existing data directory is left as it is.

`publish` without `--token` reads that file. `lstat` must be a regular file. Mode check: `(stat.mode & 0o077) === 0`. Any group or other bit exits 2, `auth file mode`, and the token is not sent. The JSON must be an object with non-empty strings `registry`, `name`, and `token`. `registry` must equal the resolved URL. Otherwise exit 2, `auth registry mismatch`.

### `serve` data directory

1. `--data` when passed.
2. `MANIFOLD_REGISTRY_DATA` when set and not empty.
3. `<repo>/registry/data`.

The CLI passes an absolute path into the server. It does not create the sqlite file.

### Functions

`registry/lib/cli.js`:

```text
parseArgs(argv) ->
  { ok: true, command, positionals, flags }
  | { ok: false, code: 2, message }

resolveRegistry(flags, env) ->
  { ok: true, registry }
  | { ok: false, code: 2, message }

authFilePath(cwd, env, scriptDir) ->
  { ok: true, file }
  | { ok: false, code: 2, message }

writeAuth(file, { registry, name, token }) ->
  { ok: true }
  | { ok: false, code: 2, message }

readAuth(file, registry) ->
  { ok: true, name, token }
  | { ok: false, code: 2, message }
```

`registry/lib/pack.js`:

```text
packDirectory(dir) ->
  { ok: true, kind: "agent"|"library", document, gzip }
  | { ok: false, code: 2|3, message }

extractTarball(gzip, outDir) ->
  { ok: true }
  | { ok: false, code: 2|3, message }
```

`document` is the publish object without a successful hash yet; `packDirectory` fills `dist.integrity` and `dist.tarball`. `gzip` is the `Buffer` of gzip bytes. `extractTarball` applies the `--out` and entry rules above. `outDir` is already absolute.

`registry/lib/server.js` exports the function `serve` calls:

```text
listen({ dataDir, host, port }) -> Promise<{ port, close }>
```

`port` is the bound port. `close` stops accepting. The CLI does not import the web renderer.

## 5. Files to create

The CLI creates these files. The server and the web add their own files in `registry/` and may add keys to the same `package.json`. This list is the CLI set.

```text
registry/package.json
registry/bin/manifold-registry
registry/lib/cli.js
registry/lib/pack.js
registry/test/pack.test.js
registry/test/cli.test.js
```

`registry/package.json` is private, name `@manifold/registry`, version `1.0.0`, `"type": "module"`, engines `{ "node": ">=22.13" }`, bin `manifold-registry` as above, `"scripts": { "test": "node --test" }`. It has no `dependencies`. The bin file is mode `0755`.

`registry/bin/manifold-registry` parses argv, dispatches, and writes stdout. `cli.js` holds argv, the registry URL, the auth file, and `fetch`. `pack.js` holds pack and extract. Tests import the exports and spawn the bin.

## 6. How it is tested, with the test commands

From the repo root. No `npm install`. No Docker. No public host. The only sockets are `127.0.0.1`.

```text
node --test registry/test/pack.test.js
node --test registry/test/cli.test.js
```

`pack.test.js` does not listen and does not import the server. `cli.test.js` spawns the bin. Cases that talk to a registry start one with:

```text
node registry/bin/manifold-registry serve --data <temp> --host 127.0.0.1 --port 0
```

The test reads one stdout line, parses `url`, and passes it as `--registry`. `MANIFOLD_REGISTRY_AUTH` is a temp file. `MANIFOLD_REGISTRY` is unset unless a case is testing that variable.

Pack cases, calling `packDirectory` and `extractTarball`:

1. Copy `citation-researcher/` to a temp directory, delete the root `package.json`, pack. The source still has no `package.json`. The archive root has `package.json` whose bytes are the synthesized document in section 4, `manifest.json`, `README.md`, `fixtures/fake-model` at mode `0o755`, and `tools/citations/run` at mode `0o755`. `dist.integrity` matches a SHA-512 of `gzip`.
2. Pack the real `citation-researcher/` directory. The archive `package.json` bytes equal the file on disk. The publish `description` is `Answer a question with citation-backed findings.` and `keywords` is `["agent"]`. `agent` is `true`. `manifest.model.id` is `gpt-4o-mini`.
3. Pack `hooks/`. Root `package.json` name is `@manifold/hooks`, version is `1.0.0`, and there is no root `manifest.json`. The entry list is the list in section 4. `agent` is `false`. `author` is `""`. `keywords` is `[]`. The publish body has no `manifest` key.
4. A temp agent whose `package.json` `version` is `9.9.9` and whose manifest `version` is `1.0.0` returns code 3, `package.json version disagrees with manifest`.
5. A symlink in the tree returns code 3, `symlink: <relative path>`.
6. Build a gzip ustar whose only file entry is named `../escape`. `extractTarball` into a missing `--out` returns code 3, `path escapes --out: ../escape`. The `--out` path does not exist. No `escape` file exists in the parent of `--out`.
7. The same extract with `--out` an empty directory leaves the directory empty.
8. A symlink entry (typeflag `2`) returns code 3, `link entry: link`. A typeflag `x` entry returns code 3, `unsupported entry: <name>`.

CLI cases, spawning the bin:

1. No command, an unknown command, an unknown flag, `install citation-researcher --out <dir>`, and `install @manifold/hooks --out <dir>` each exit 2 with empty stdout.
2. `serve --port 0` prints one JSON line whose `url` is `http://127.0.0.1:<port>` and whose `port` is that port. A second request can `POST /v1/users` on that URL. This case needs `listen`.
3. Against that server: `adduser --name alice --password secret --registry <url>` exits 0 with empty stdout. `login` with the same name, password, and URL exits 0 with empty stdout. The auth file mode is `0600` and its `registry` is `<url>`. `publish` of the temp agent with no `--token` exits 0. `publish` of `hooks/` exits 0. A second `publish` of the same agent version exits 1 with empty stdout and the server's `error` string on stderr.
4. `search agent --registry <url>` exits 0. Stdout parses as `{ "packages": [ ... ] }` and the names include `citation-researcher` and `@manifold/hooks`.
5. `view citation-researcher@1.0.0` and `view @manifold/hooks@1.0.0` each print one JSON object. The hooks object `name` is `@manifold/hooks`.
6. `install citation-researcher@1.0.0 --out <empty>` exits 0. `<empty>/manifest.json` bytes equal the packed manifest. A second install into that same directory exits 2, `out is not empty`.
7. `install` of a version whose bytes hash to something other than `dist.integrity` exits 1, `integrity mismatch`, and does not create `--out`.
8. An auth file with mode `0644` makes `publish` exit 2, `auth file mode`, with empty stdout.

The pack file is green before the server exists. The serve, publish, and install cases in `cli.test.js` need `listen` and the routes in the brief.

## 7. Dependencies on the other registry parts (server, web, CLI)

**Server.** The CLI depends on the brief's routes and status codes, and on these details the brief leaves to the stored document:

- `GET /v1/packages/:name/:version` returns JSON with `name`, `version`, and `dist.integrity` (`sha512-` of the gzip bytes). `version` of `latest` returns the highest semver, with prerelease only when every published version is a prerelease.
- `GET /v1/packages/:name/-/:filename` returns those gzip bytes, `Content-Type: application/gzip`, under the filename formula in section 4. The server percent-decodes the filename segment once.
- `PUT /v1/packages/:name` accepts the publish document, including `author: ""` and `keywords: []` for `@manifold/hooks`, and `keywords: ["agent"]` for an agent whose `package.json` has no keywords. `201` on a new version. A repeat version, a non-owner, a bad integrity, and a `../escape` entry fail with `{ "error": "<message>" }` and no new version.
- Scoped publish and fetch use `/v1/packages/@manifold%2Fhooks`.
- `listen({ dataDir, host, port })` binds `host` and `port` (`0` allowed), does not write stdout, and does not log passwords, tokens, or `Authorization`.
- The default data directory may contain `auth.json` because that is the default auth path. The server does not delete or migrate that file. Blobs stay addressed by the sha512 hex of the gzip bytes.

The CLI does not open sqlite and does not inspect tarball entries on the server's behalf. It refuses escapes on `install`. The server still refuses them on `publish`.

**Web.** The CLI does not request `GET /`, `GET /package/...`, or `GET /publish`. The web prints the two command lines in section 4. The install line is the same argv `install` accepts, including `@manifold/hooks@1.0.0` as one shell word.

**CLI.** Pack and extract are this project's own library. `publish` and `install` are the only callers. The bootloader, runtime, hooks, citation-researcher, and workflow are not imported. `hooks/` and `citation-researcher/` are directories the tests pack. Publishing them does not change their files and does not write `package.integrity` back into a manifest.

## 8. Risks

- **Pax and GNU long names.** An extractor that trusts a later long-name header can miss `..` in the ustar name. Typeflag `x`, `g`, `L`, and `K` exit 3 before any write. A future pack of a path longer than the ustar fields has to stay inside that rule or grow a real pax writer. The trees this note packs do not need one.
- **Gzip expansion.** The 20 MiB cap applies to the gzip bytes and to the inflated tar. A small gzip that expands past the cap exits 3.
- **`private` and `files`.** Treating `"private": true` as "do not publish", or packing only `hooks/package.json` `files`, drops the v1 libraries or drops `test/`. This CLI packs the tree described in section 4.
- **Auth file beside the database.** The default auth path is `<repo>/registry/data/auth.json`, inside the default data directory. The token is a raw bearer secret. Mode `0600` and the group/other-bit refusal are what keep `publish` from sending a copied world-readable file. A server wipe of every file in that directory removes the login.
- **Ephemeral login.** The replacement in section 4 is load-bearing for `serve --port 0`. Implementing the brief's "only when `--registry` is the default" sentence makes `login` then `publish` fail against that port unless every caller passes `--token`.
- **Passwords on argv.** `--password` is visible to other users on the same machine. The brief requires that flag. The process still does not write the password to stdout, stderr, or the auth file.
- **Manifests are not schema-checked here.** An agent tarball whose `manifest.json` has a valid name and version and is missing `model.id` still publishes. The package page then has no model id to show. `citation-researcher/manifest.json` has `model.id` `gpt-4o-mini`, and the pack test asserts that field in the publish document.
- **Integrity is of the gzip bytes, not of each file.** A test that re-packs a directory and compares hashes is comparing two calls in one Node process. Checked-in base64 will drift if the zlib wrapper bytes change. Tests hash the buffer `packDirectory` just returned.
- **`--host` other than loopback.** The default is `127.0.0.1`. `--host` can widen the bind. The URL grammar still rejects credentials in the registry URL.
