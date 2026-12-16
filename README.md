# Kanbalone

[日本語](README.ja.md) · [User guide](https://wamukat.github.io/kanbalone/en/user-guide/) · [API](https://wamukat.github.io/kanbalone/en/api/) · [Upgrades](https://wamukat.github.io/kanbalone/en/migration/)

Kanbalone is a local board for developers working solo or with AI. Keep research and implementation notes on a ticket so you can pick up the same work in the browser or through an AI tool using the API.

Start with your own tasks or import an issue from GitHub, GitLab or Redmine. Keep working notes separate from the original issue and send back only the comments you choose.

![A developer meetup board with four lanes](docs/assets/user-guide/en-kanban.png)

## Quick Start

Kanbalone has no built-in authentication. This example binds the port to your computer’s loopback address. [Back up the database and attachments before upgrading](docs/en/migration-guide.md#database-and-image-backup)

```bash
docker run --rm \
  -p 127.0.0.1:3000:3000 \
  -v kanbalone-data:/app/data \
  ghcr.io/wamukat/kanbalone:v1.12.1
```

Open [Kanbalone](http://127.0.0.1:3000) in your browser. The `kanbalone-data` volume keeps your work when you recreate the container. [Finish your first ticket](https://wamukat.github.io/kanbalone/en/user-guide/first-ticket/)

Use `ghcr.io/wamukat/kanbalone:latest` for the latest stable version.

## Explore workflows

- [Work on a ticket](docs/en/tickets.md) — Notes, Tasks, comments and change history
- [Find and move tickets](docs/en/organize.md) — Search, tags, List, bulk actions and restore
- [Groups and Flow](docs/en/planning.md) — Track progress and follow dependencies
- [Respond in an inbox](docs/en/inbox.md) — Review requests across boards and set up actions
- [Connect external issues](docs/en/remote.md) — GitHub, GitLab, Redmine and PR or MR links
- [Record code changes](docs/en/records.md) — Attach a patch or post from Git
- [Who Kanbalone helps](docs/en/product-positioning.md)

<details>
<summary>Docker Compose, storage and reverse proxies</summary>

## Docker Compose

Run the published image with Compose:

```bash
docker compose -f docker-compose.image.yml up
```

Change the host port:

```bash
KANBAN_PORT=3457 docker compose -f docker-compose.image.yml up
```

The app stores its SQLite database and attached images here:

```text
/app/data/kanbalone.sqlite
/app/data/attachments/
```

The provided Compose file uses a Docker named volume, `kanbalone-data`, for persistence.
Keep the database and image files together when taking a backup or restoring data. See the [backup and restore instructions](docs/en/migration-guide.md#database-and-image-backup).

On Windows, use Docker Desktop or Rancher Desktop with WSL2 and keep the named volume setup.

Kanbalone does not include authentication. Do not expose it directly to untrusted networks.

Browser API writes require the same origin. If a reverse proxy changes the public scheme, host or port, set `KANBALONE_PUBLIC_ORIGIN=https://kanbalone.example` in the server environment (or before starting Compose). Use the exact origin without a trailing slash. See the [browser request policy](docs/en/ai-api-guide.md#browser-origin-policy). CLI requests without an Origin header keep working.

</details>

<details>
<summary>Local development and testing integrations</summary>

## Local Development

```bash
pnpm install
pnpm dev
```

Default URL:

```text
http://127.0.0.1:3000
```

Remote provider sandbox for GitLab and Redmine:

```bash
docker compose -f docker-compose.remote-providers.yml up -d
pnpm sandbox:remote-providers
```

Kanbalone shows the remote issue import action only when at least one remote provider credential is configured. The import panel lists configured providers only.

See [Remote provider sandbox](docs/en/developer/remote-provider-sandbox.md).

</details>

## Codex Skill

Kanbalone distributes the `kanbalone-api` skill for API-only kanban operations:

```bash
mkdir -p "${CODEX_HOME:-$HOME/.codex}/skills"
cp -R skills/kanbalone-api "${CODEX_HOME:-$HOME/.codex}/skills/"
```

When you use only the Docker image, fetch the skill from the matching GitHub release tag to the host running Codex:

```bash
tmpdir=$(mktemp -d)
curl -L https://github.com/wamukat/kanbalone/archive/refs/tags/v1.12.1.tar.gz \
  | tar -xz -C "$tmpdir" kanbalone-1.12.1/skills/kanbalone-api
mkdir -p "${CODEX_HOME:-$HOME/.codex}/skills"
cp -R "$tmpdir"/kanbalone-1.12.1/skills/kanbalone-api "${CODEX_HOME:-$HOME/.codex}/skills/"
rm -rf "$tmpdir"
```

The skill runs from the host and talks to the Kanbalone HTTP API, for example `http://127.0.0.1:3000`.

## Documentation

For users and API clients:

- [User guide](docs/en/user-guide.md)
- [Upgrade and migration guide (users and AI)](docs/en/migration-guide.md)
- [Data model and concepts](docs/en/concepts.md)
- [AI API guide](docs/en/ai-api-guide.md)
- [API examples](docs/en/api-examples.md)
- [OpenAPI](docs/openapi.yaml)

For developers and maintainers:

- [Development](docs/en/developer/development.md)
- [Remote provider sandbox](docs/en/developer/remote-provider-sandbox.md)
- [Docker image distribution](docs/en/developer/docker-image-distribution.md)
- [Release process](docs/en/developer/release.md)
- [Performance tooling](docs/en/developer/performance.md)
- [Dialog button policy](docs/en/developer/dialog-button-policy.md)
- [Design system](docs/en/developer/design-system.md)

## Tech Stack

- Node.js 26.13.1 LTS
- Fastify
- SQLite via `better-sqlite3`
- TypeScript
- Vanilla HTML/CSS/JavaScript
- Lucide-style SVG icons

## License

[MIT](LICENSE)
