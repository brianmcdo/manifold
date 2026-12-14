# Registry contract

This file wins when it disagrees with `docs/research/registry-server.md`, `docs/research/registry-web.md`, or `docs/research/registry-cli.md`. Those notes still supply the behavior this file does not restate. Do not edit `spec/`. Do not change bootloader, runtime, hooks, citation-researcher, or workflow.

## Product

`registry/` is one Node package, `@manifold/registry` at `1.0.0`, private, ESM, engines `>=22.13`, no dependencies. The server, the HTML, and the CLI live in that package.

An agent tarball has root `manifest.json`. A library tarball has root `package.json` and no root `manifest.json`. Versions are immutable. The first publisher owns the name.

## Stack

Plain JavaScript. `node:sqlite` `DatabaseSync`, `node:http`, `node:crypto` `scryptSync` and `timingSafeEqual`. Tests are `node --test`. They may bind `127.0.0.1` on port `0`. They must not call a public host, a model, or Docker, and they must not write `registry/data/`.

## Resolved disagreements

1. **Tarball inspect.** `inspectTarball` reads root `package.json`, `manifest.json`, and `README.md` from the gunzipped ustar in memory. Publish does not extract into a temp directory. The only publish write is the gzip file at `tarballs/<sha512-hex>.tgz`.
2. **Browser publish.** `POST /publish` is `multipart/form-data` with fields `token` and `tarball`. There is no client script. `PUT /v1/packages/:name` stays JSON and accepts the token only as `Authorization: Bearer`. The HTML route does not log the token.
3. **Auth file.** `login` always writes it, for the registry URL it just used. `publish` reads it when `--token` is omitted. Tests set `MANIFOLD_REGISTRY_AUTH`.
4. **Tarball filename.** `tarballFilename(name, version)` is the server rule: the segment after the only `/`, or the whole name, then `-${version}.tgz`. `@manifold/hooks@1.0.0` is `hooks-1.0.0.tgz`. `install` downloads `dist.tarball` from the version document. That path is `/v1/packages/<encodePackageName(name)>/-/<encodeURIComponent(filename)>`. The CLI does not build `@manifold-hooks-1.0.0.tgz`.
5. **Module paths.** Implementation files are under `registry/src/` and `registry/bin/`. There is no `registry/lib/`.
6. **Listen result.** `listen` returns `{ url, host, port, close }`. It writes nothing to stdout. The CLI prints the listen line from that object.
7. **Request order.** `assertRawUrl`, then `handleApi`, then `handleWeb`. `handleWeb` returns false for `/v1` and `/v1/*` and does not read that body. Package name segments use `splitRawUrl` and `parsePackageName`. They do not use the WHATWG pathname, because that turns `%2F` into a slash.
8. **Library text fields.** `description`, `author`, and `license` may be `""` when `agent` is false, so `@manifold/hooks` can be published with no `author`. When `agent` is true, each of those strings has length 1 through 4096. Control characters are rejected in either case.
9. **File mode in the archive.** `packUstar` entries are `{ name, bytes?, mode? }`. A name ending in `/` is a directory at mode `0o755`. A file mode is `0o644` or `0o755`. The default is `0o644`. The CLI sets `0o755` when the source mode includes owner-execute (`0o100`).
10. **Install command text.** The package page prints `manifold-registry install <name>@<version> --out <dir>`. The publish page prints `manifold-registry publish [dir]`.

## Files

Only the named part creates these files. `registry/package.json` and `registry/.gitignore` belong to the server part. The other parts do not rewrite them.

Server:

- `registry/package.json`
- `registry/.gitignore` (`data/`)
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

Web:

- `registry/src/web.js`
- `registry/src/registry.css`
- `registry/test/web.test.js`

CLI:

- `registry/bin/manifold-registry` (mode `0755`)
- `registry/src/cli.js`
- `registry/src/pack.js`
- `registry/test/cli.test.js`
- `registry/test/pack.test.js`

`package.json` is the object in `docs/research/registry-server.md` section 5. No `dependencies`.

## Shared functions

Server exports, as `docs/research/registry-server.md` section 4, plus:

```javascript
readPackagePage(db, name, version) 
// version undefined means latest
// { status: 200, doc, versions } | { status, error }
// doc is the version document. versions is newest-first semver strings.
// Not found and invalid version return a status, they do not throw.

publishGzip(db, dataDir, token, gzipBytes)
// { status: 201, name, version } | { status, error }
// Builds the publish body from the archive the same way the CLI does,
// then runs publishPackage. Expected failures do not throw.
```

`publishGzip` field rules match the CLI pack document (`docs/research/registry-cli.md`, "Pack layout"), including `keywords: ["agent"]` when an agent `package.json` omits `keywords`, and `author: ""` for a library with no author. The gzip bytes are hashed with `sriSha512` and sent as base64 inside that body. The caller does not supply a digest.

`listen({ dataDir, host, port, handleWeb })` passes this `ctx` into `handleWeb`:

```javascript
{
  db,
  dataDir,
  searchPackages,   // (db, q) => { packages }
  readPackagePage,  // (db, name, version)
  publishGzip       // (db, dataDir, token, gzipBytes)
}
```

`searchPackages`, `getPackageDocument`, `getVersionDocument`, `publishPackage`, `handleApi`, `splitRawUrl`, `parsePackageName`, `encodePackageName`, `packUstar`, `inspectTarball`, and `sriSha512` keep the signatures in the server note.

CLI exports, in `registry/src/cli.js` and `registry/src/pack.js`, keep the signatures in `docs/research/registry-cli.md` section "Functions", with `listen` imported from `registry/src/server.js` rather than a `lib/server.js`.

Web exports keep `docs/research/registry-web.md` section 4.7, except `publishGzip` is the four-argument function above and `WebCtx` includes `dataDir`.

## CLI data directory

`serve` resolves the data directory and passes that absolute path to `listen`. Order: `--data`, then `MANIFOLD_REGISTRY_DATA`, then `<repo>/registry/data`. Repo discovery walks upward from `process.cwd()` and then from `registry/bin/` for `spec/schema/manifest.schema.json`. `resolveDataDir` remains for callers that omit the path.

## v1 bar

`npm test --prefix registry` covers the server, web, and CLI notes' test sections. One test publishes a packed `citation-researcher` and a packed `hooks/` through the running server, searches both, reads the agent page HTML for `gpt-4o-mini` and the library page without `id="agent"`, installs one version, and rejects a repeated version, a non-owner, a bad integrity, and an entry named `../escape`.
