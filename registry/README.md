# Registry

A local registry for Manifold packages. One Node process stores the index and the tarballs and serves the HTML. The CLI publishes, installs, and queries it. The bootloader does not contact this process. Sibling folders remain the pins a local build uses.

An agent directory has `manifest.json`. Its `name` and `version` are the package identity. A library directory has `package.json` and no root `manifest.json`, which is how `@manifold/hooks` is published. The first publisher owns the name. A version cannot be published twice.

Metadata is SQLite. Tarball bytes are files named by the sha512 of the gzip. The default data directory is `registry/data`, which is gitignored. `MANIFOLD_REGISTRY_DATA` or `serve --data` selects another directory. The server listens on `127.0.0.1:4873` unless `--host` or `--port` is set.

```sh
node registry/bin/manifold-registry serve
node registry/bin/manifold-registry adduser --name <name> --password <password>
node registry/bin/manifold-registry login --name <name> --password <password>
node registry/bin/manifold-registry publish citation-researcher
node registry/bin/manifold-registry search citation
node registry/bin/manifold-registry view citation-researcher
node registry/bin/manifold-registry install citation-researcher@1.0.0 --out <empty-dir>
```

`login` writes `registry/data/auth.json` at mode `0600` with the registry URL, the user name, and the token. Set `MANIFOLD_REGISTRY_AUTH` to write that file somewhere else. `publish` reads it when `--token` is omitted. `MANIFOLD_REGISTRY` overrides the default URL `http://127.0.0.1:4873`.

`serve` prints one JSON line and stays in the foreground:

```json
{"ok":true,"host":"127.0.0.1","port":4873,"url":"http://127.0.0.1:4873"}
```

`search` and `view` print one JSON object and a newline. The other commands print nothing on success. Exit 2 is a local argument or path error. Exit 1 is a registry response the command cannot use. Exit 3 is a pack or extract refusal, including a symlink in the source tree and an archive entry that escapes `--out`.

The HTML is server-rendered. `/` is search. `/package/<name>` is the latest version, including the model id, tool names, and hook ids when the package is an agent. `/publish` accepts a token and a `.tgz` file. Publisher text is escaped. The readme is shown as text.

There are no npm dependencies. Node is `>=22.13`.

```sh
npm test --prefix registry
```
