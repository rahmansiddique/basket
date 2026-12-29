# Basket

A small shared shopping list with an HTTP API, a React web app and a SwiftUI app.

The app is simple on purpose. The point of this repo is **how it was built**: by a team of Claude Code agents, each with its own folder, its own rules and an independent reviewer.

## How the team works

![How the agent team works, from set-up to merge](docs/basket-agents.gif)

| Agent | Owns | Model |
|---|---|---|
| Lead | `contract/`, `specs/`, root files | Opus |
| [api](.claude/agents/api.md) | `api/` | Sonnet |
| [web](.claude/agents/web.md) | `web/` | Sonnet |
| [ios](.claude/agents/ios.md) | `ios/` | Sonnet |
| [reviewer](.claude/agents/reviewer.md) | Nothing. It reports problems and does not fix them | Opus |

1. **Decide.** I set a goal. The lead lists the open questions and I answer them.
2. **Contract.** The lead updates [the API contract](contract/openapi.yaml) and [the spec](specs/delete-item.md). I commit them to `main`.
3. **Build.** The three agents work in parallel, each in its own git worktree.
4. **Review.** The reviewer gets only the branch name and the spec, never the author's report.
5. **Merge.** Only I merge.

The rules every agent follows are in [CLAUDE.md](CLAUDE.md). The ones that mattered most:

- The contract is the source of truth. An agent that finds a gap stops and reports it.
- An agent cannot change an existing test to make it pass without my approval.
- Each agent edits only its own folder.

## What the reviewer caught

The web branch for the delete feature took three reviews. The reviewer found timing and keyboard focus problems that the author's passing tests had missed, and proved them with failing tests of its own.

## Run it

You need Node 24 or later. The iOS app also needs a recent Xcode that supports its project format (created with Xcode 27.3).

```bash
# API, on http://localhost:3000/v1
cd api && npm start
```

```bash
# Web, on http://localhost:5173
cd web && npm install && npm run dev
```

For iOS, start the API, open `ios/Basket/Basket.xcodeproj` and run it on a simulator.

The API has no accounts, so run it only on your own machine or a trusted network.

## Tests

```bash
cd api && npm test
cd web && npm test
cd ios/Basket && xcodebuild test -project Basket.xcodeproj -scheme Basket \
  -destination 'platform=iOS Simulator,name=iPhone 17e,OS=27.0'
```

## Known limits

- Changes from other people appear after a reload or refresh, not live.
- There is no limit on request size.
- Deleting with VoiceOver has no automated test.
- The design is basic. That is next.
