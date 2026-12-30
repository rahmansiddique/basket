# Basket

A small shared shopping list with an HTTP API, a web app and a SwiftUI app.

## Folder ownership

Each agent edits only its own folder.

- `api/`: API agent. Server, SQLite database, schema and API tests.
- `web/`: web agent. Web app, with its own `package.json` and lockfile.
- `ios/`: iOS agent. SwiftUI app and its tests. The user creates the Xcode project; do not generate one.
- `contract/`: lead only. `openapi.yaml`, with its examples inline. Read-only for the three agents.
- Root files (this file, `README`, `.gitignore`, CI): lead only. There is no root workspace or shared lockfile.
- `assistant/`: the user writes this by hand. Agents may review it, but never edit it.

## Contract

- `contract/openapi.yaml` is the source of truth for the API.
- Only the lead edits it, and only after the user approves the change.
- If you find a gap, an ambiguity or a mismatch in it, stop and report it. Do not guess or work around it.
- The database schema is private to `api/`. Web and iOS know only the contract and must not rely on anything else about the API.

## Local development

- Port 3000 belongs to the API. Nothing else may use it, including the web dev server.
- The web dev server proxies `/v1` to `http://localhost:3000`, so the API needs no CORS.

## Tests

- Every behaviour change needs a test in the same branch.
- API tests use a fresh in-memory SQLite database, never a file on disk or shared state.
- iOS tests must run from the command line with `xcodebuild test`.
- A failing test means the code is wrong until shown otherwise. Fix the
  code, not the test.
- Never change, delete, skip or loosen an existing test without the
  user's approval. Stop and report the test, why it fails, and the change
  you propose. A contract change the user approved is a valid reason, but
  still ask.
- Adding new tests is always fine, including in existing test files.
- Exception: the empty placeholder tests Xcode generated may be replaced.

## Git

- Work on a branch. Agents, including the lead, never merge or push to `main`; only the user merges.
