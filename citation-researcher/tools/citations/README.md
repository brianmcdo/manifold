# citations

Search the markdown files in `fixtures/` and return paths a person can open.

The harness does not parse this file. It spawns `run` in this directory with empty argv. Stdin is one JSON object and a newline. The object has a string `query`.

Stdout on success is one JSON object and a newline. It has `matches`. Each match has `citation`, then `excerpt`. A citation looks like `fixtures/compact.md`. Paths use forward slashes and are relative to the manifest directory.

Tokens are the `[A-Za-z0-9]+` runs in `query`, lowercased, minus the stoplist (`what`, `does`, `the`, `do`, `with`, `from`, `that`, `this`, `and`, `for`, `how`, `when`, `where`, `which`, `who`, `why`, `can`, `are`, `was`, `has`). No tokens left means no matches. A file matches when every remaining token is a case-insensitive substring of its text. The excerpt is the first line that contains every remaining token, or the first non-empty line when the file matches but no single line contains them all. Matches are sorted by citation path.

The process exits 0 when `fixtures/` was readable, including when nothing matched. It exits 1, with empty stdout and one stderr line, when `query` is missing or `fixtures/` cannot be read.
