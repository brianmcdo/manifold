# Registry swarm brief

Build a local package registry for this repository. A person, or an agent, can publish a package, search for it, open it, and download an exact version. The web UI is the place to search and read. The CLI is the place to publish, install, and query. One Node process serves the HTTP API and the HTML.

Do not edit `spec/`. Do not change bootloader, runtime, hooks, citation-researcher, or workflow behavior. Sibling folders remain the stand-in those projects use. This registry is a new sibling, `registry/`.

## Read

- `README.md` (through "Dependencies")
- `spec/schema/manifest.schema.json` (`name`, `version`, `packageRequirement`)
- `docs/swarm/01-contract.md` (stack rules to stay compatible with)
- `hooks/package.json`
- `citation-researcher/manifest.json`
- this brief

## Product

The registry stores gzipped tarballs and a metadata index.

Two publishable kinds, one index:

- **Agent.** The tarball root contains `manifest.json`. `name` and `version` in that file are the package identity. `name` matches the schema pattern `^[a-z][a-z0-9]*(-[a-z0-9]+)*$`. The CLI may write a `package.json` at pack time when the directory does not have one; the packed `package.json` `name` and `version` must equal the manifest.
- **Library.** The tarball root contains `package.json` and no `manifest.json`. `name` may be scoped (`@manifold/hooks`). This is how the hooks package is published. The name pattern is the schema's `packageRequirement.name`: `^(@?[A-Za-z0-9_.-]+/)?[A-Za-z0-9][A-Za-z0-9_.-]*$`.

A tarball with both files is an agent. If `package.json` `name` or `version` disagrees with the manifest, publish fails. Versions are immutable. A second publish of the same name and version fails. The first successful publisher owns the name. Only the owner publishes later versions.

`dist.integrity` is SRI `sha512-<base64>` of the gzipped tarball bytes. Downloaders verify it. The digest is the value a later manifest pin would store in `package.integrity`. This version of the registry does not edit those pins and does not teach the bootloader to fetch.

## Preferred stack

Plain JavaScript, ESM, Node `>=22.13` so `node:sqlite` is available. No TypeScript and no compile step. One `registry/package.json`. Metadata in a SQLite file via `node:sqlite` `DatabaseSync`. Tarball bytes as files beside it, addressed by the sha512 hex of the gzip bytes. Default data directory `registry/data`, override with `MANIFOLD_REGISTRY_DATA`. Default listen `127.0.0.1:4873`. Passwords with `node:crypto` `scrypt`. Tokens are random bearer secrets; store only a hash.

Tests are `node --test`. They may bind `127.0.0.1` on an ephemeral port. They must not call a public host, a model, or Docker.

Prefer the smallest design that meets this brief. Object in your research note if a preferred choice cannot work, and give one concrete replacement.

## HTTP API

JSON, UTF-8. Errors are `{ "error": "<message>" }` with an HTTP status. No HTML in API responses.

Scoped names in the path use a single segment with `%2F` between scope and name, as in `/v1/packages/@manifold%2Fhooks`.

| Method and path | Auth | Behavior |
| --- | --- | --- |
| `POST /v1/users` | no | Body `{ "name", "password" }`. Creates the user. `201`. |
| `POST /v1/login` | no | Body `{ "name", "password" }`. `200` and `{ "token", "name" }`. |
| `GET /v1/me` | bearer | `{ "name" }`. |
| `PUT /v1/packages/:name` | bearer, owner | Publish. Body below. `201` on a new version. |
| `GET /v1/packages?q=` | no | Search. `{ "packages": [ { "name", "description", "version", "keywords", "updated" } ] }`. `q` empty lists recent packages. |
| `GET /v1/packages/:name` | no | All versions, newest semver first, plus the document for `latest`. |
| `GET /v1/packages/:name/:version` | no | One version document. `version` may be `latest`. |
| `GET /v1/packages/:name/-/:filename` | no | Tarball bytes. `Content-Type: application/gzip`. |

Publish body:

```json
{
  "name": "citation-researcher",
  "version": "1.0.0",
  "description": "Answers a question from local fixture files and returns citations.",
  "author": "manifold",
  "license": "MIT",
  "keywords": ["agent"],
  "readme": "# Citation researcher\n",
  "agent": true,
  "manifest": {},
  "dist": {
    "integrity": "sha512-...",
    "tarball": "<base64 of the gzipped tarball>"
  }
}
```

`manifest` is present only for agents and is the parsed `manifest.json` object. The server stores it for the package page. It does not re-run the agent. `dist.tarball` decoded bytes must hash to `dist.integrity`. Reject a decoded tarball larger than 20 MiB. Reject tarball entry names that are absolute, contain `..`, or contain a link entry. The server does not extract the tarball onto a general directory except to read `package.json`, `manifest.json`, and `README.md` from the archive root in a test-only or publish-time check; those reads must not write outside a temp directory created for that request.

`latest` is the highest semver, including prerelease only when every published version is a prerelease. Compare with the semver precedence rules, not string sort.

## Web

Same process. Server-rendered HTML, one stylesheet, no frontend build, no client framework.

- `GET /` — search box and recent packages.
- `GET /package/:name` — name, description, latest version, install command, readme, version list, and for agents the model id, tool names, and hook ids.
- `GET /package/:name/:version` — that version.
- `GET /publish` — a form: token, and a `.tgz` file. It posts to the publish API. The page also shows the CLI command.

Escape every value that came from a publisher before it is placed in HTML. Render readme as text inside `<pre>` for v1, not as HTML.

## CLI

Executable `registry/bin/manifold-registry`.

```text
manifold-registry serve [--data <dir>] [--host 127.0.0.1] [--port 4873]
manifold-registry adduser --name <name> --password <password> [--registry <url>]
manifold-registry login --name <name> --password <password> [--registry <url>]
manifold-registry publish [dir] [--registry <url>] [--token <token>]
manifold-registry install <name>@<version> --out <dir> [--registry <url>]
manifold-registry search <text> [--registry <url>]
manifold-registry view <name>[@<version>] [--registry <url>]
```

Default registry URL is `MANIFOLD_REGISTRY` or `http://127.0.0.1:4873`. `login` writes the token to `registry/data/auth.json` in the current repo when `--registry` is the default, mode `0600`. `publish` packs `[dir]` or the cwd. `install` extracts into `--out`, which must be empty or missing, and refuses archive entries that escape that directory. `search` and `view` print JSON to stdout.

## v1 bar

From a temp data directory, a test can:

1. Start the server on an ephemeral port.
2. Register a user and log in.
3. Publish `citation-researcher` from a packed agent directory and `@manifold/hooks` from a packed library directory.
4. Search and find both.
5. Open the package page HTML and see the agent model id on the agent and the package name on the library.
6. Install one version into an empty directory and match the integrity.
7. Fail a second publish of the same version, a publish by a non-owner, a bad integrity, and a tarball entry of `../escape`.

## Non-goals

- npm wire compatibility, and proxying registry.npmjs.org.
- Hosting PyPI, Cargo, Conan, Composer, or git forges.
- Teaching the bootloader or the runtime to download from this registry.
- Accounts beyond a name and a password. No email, OAuth, orgs, or teams.
- Unpublish that allows the version number to be reused. No stars, downloads graph, or dependents page.
- Malware scanning, signing beyond the sha512 integrity, or a public multi-tenant deploy.

## Security

- Bind `127.0.0.1` unless `--host` is set.
- Package names are a single path segment after decoding `%2F` once. Reject `%2F` elsewhere, extra slashes, and `..`.
- Do not follow symlinks when packing or extracting.
- Do not log passwords, tokens, or `Authorization` headers.
- Constant-time compare for token hashes.

## Research document

Write only your assigned file. Do not edit other files. Do not commit. Do not implement.

Required sections:

1. What v1 does
2. What v1 does not do
3. Stack, and why
4. Exact interfaces other projects rely on (commands, filenames, function signatures, JSON shapes)
5. Files to create
6. How it is tested, with the test commands
7. Dependencies on the other registry parts (server, web, CLI)
8. Risks

Server research: `docs/research/registry-server.md`. Storage, auth, publish checks, HTTP routes, tarball inspection.

Web research: `docs/research/registry-web.md`. Routes, HTML structure, escaping, the publish form, agent summary.

CLI research: `docs/research/registry-cli.md`. Argument parsing, pack, extract, auth file, stdout.
