# Development

## Requirements

- Node.js 26.13.1 LTS
- pnpm 10

If you use Volta:

```bash
volta install node@26.13.1
volta install pnpm@10.33.0
```

Node.js 25 and newer do not bundle Corepack. Install the pinned package manager explicitly when it is not already available:

```bash
npm install --global pnpm@10.33.0
```

The repository pins Node.js 26.13.1 through Volta. After changing Node versions, reinstall dependencies and rebuild the native SQLite extension under the new runtime:

```bash
pnpm install --frozen-lockfile
pnpm rebuild better-sqlite3
pnpm check
pnpm test:e2e
```


## Local Setup

Install dependencies:

```bash
pnpm install
```

Run in development mode:

```bash
pnpm dev
```

Build:

```bash
pnpm build
```

Run the built app:

```bash
pnpm start
```

Default URL:

```text
http://127.0.0.1:3000
```

## Testing

Run API and unit tests:

```bash
pnpm test
```

API changes also follow the [contract audit checklist](../../development/api-audit.md#change-review-checklist). Keep the operation inventory, OpenAPI, both language guides, consumers and regression tests aligned. `pnpm test` checks registered API method/path coverage; it does not prove full schema or behavior equivalence.

Run E2E tests:

```bash
pnpm test:e2e
```

Type-check:

```bash
pnpm exec tsc -p tsconfig.json --noEmit
```

## UI Preference Storage

Browser-side UI preferences are stored in `localStorage` under `kanbalone:ui-preferences`. The stored payload is versioned.

Stored values:

- Last opened board ID
- Kanban/List view per board
- Filter values per board
- Open/closed state of the `Status` and `Priority` filter menus per board

E2E coverage is split by responsibility: `test/e2e/filters.spec.ts` covers filter behavior, while `test/e2e/preferences.spec.ts` covers localStorage restoration and UI preferences. When changing the preference format, update migration handling and `preferences.spec.ts` together.

## Tech Stack

- Node.js 26.13.1 LTS
- pnpm
- Fastify
- SQLite via `better-sqlite3`
- Vanilla HTML/CSS/JavaScript
- TypeScript



## Lane completion migration

Before upgrading, back up the database while the old app is still available. Existing lanes become normal lanes, regardless of their names. For each board with resolved tickets (including archived tickets), the migration creates a separate `Completed (migration)` lane, adding a numeric suffix on name collision, and moves only resolved tickets there. Existing completion/archive flags, IDs and relationships are preserved. Unresolved tickets stay in their original lanes. Migration runs once in a transaction; a failure rolls back the entire change. Old exports follow the same preservation rule on import.

The previous app version cannot safely write the new completion model. To roll back, restore the pre-upgrade database as well as the old image. Acceptance is a normal lane for human review; do not mark a pre-existing Done lane complete unless all tickets in it should now be resolved.


See the [detailed migration procedure for users and AI agents](../migration-guide.md).

## Maintaining the public guides

- When an action changes name, location or result, follow it from both READMEs and the indexes in `docs/{ja,en}/user-guide.md`. Check instructions and images in both languages. Add new topics to both indexes and to `topics` in `scripts/build-pages.mjs`.
- Capture localized images in `docs/assets/user-guide/` using synthetic data. The current examples use v1.12.1, Chromium, 1600×900, light mode and a fictional developer meetup. The demo shows board naming, default lanes, ticket creation, Todo, Doing and Done. Verify saved results before capturing them.
- Run `KANBALONE_PAGES_BASE_PATH=/kanbalone pnpm docs:build` to check deployment paths and fragments in `dist/pages`. Verify language switching and follow links from each README to the first ticket and backup instructions in a browser.

## Developer and maintainer guides

- [Remote provider sandbox](./remote-provider-sandbox.md)
- [Docker image distribution](./docker-image-distribution.md)
- [Release process](./release.md)
- [Performance tooling](./performance.md)
- [Dialog button policy](./dialog-button-policy.md)
- [Design system](./design-system.md)
