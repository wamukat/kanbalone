# Kanbalone User Guide

Kanbalone is a local board for developers working solo or with AI. Keep research and implementation notes on a ticket so you can pick up the same work in the browser or through an AI tool using the API.

[Start with Docker](#docker) · [Finish your first ticket](./first-ticket.md) · [Back up the database and attachments before upgrading](./migration-guide.md#database-and-image-backup)

## Find a task

- <a id="5-read-a-ticket"></a>[Work on a ticket](./tickets.md) — Notes, Tasks, comments and change history
- <a id="find-and-open-tickets-with-the-keyboard"></a>[Find and move tickets](./organize.md) — Search, tags, List, bulk actions and restore
- <a id="13-organize-work-with-groups"></a>[Groups and Flow](./planning.md) — Track progress and follow dependencies
- [Respond in an inbox](./inbox.md) — Review requests across boards and set up actions
- [Connect external issues](./remote.md) — GitHub, GitLab, Redmine and PR or MR links
- <a id="implementation-records"></a>[Record code changes](./records.md) — Attach a patch or post from Git
- [Board and display settings](./settings.md) — Lanes, completion, language and appearance

<a id="docker"></a>
## Start with Docker

Kanbalone has no built-in authentication. This example binds the port to your computer’s loopback address.

```bash
docker run --rm \
  -p 127.0.0.1:3000:3000 \
  -v kanbalone-data:/app/data \
  ghcr.io/wamukat/kanbalone:v1.13.0
```

Open [Kanbalone](http://127.0.0.1:3000) in your browser. The `kanbalone-data` volume keeps your work when you recreate the container.

- [Finish your first ticket](./first-ticket.md) — Create a board and move a card

On Windows, use the named volume shown above with Docker Desktop or Rancher Desktop running on WSL2. The `ghcr.io/wamukat/kanbalone:latest` tag selects the latest stable release.

<a id="docker-compose"></a>
## Run with Docker Compose

In the repository root, check `image` in `docker-compose.image.yml` and set the tag to the version you want. The file may specify a different version from the example above.

**Keeping existing data?** [Make a backup](./migration-guide.md#database-and-image-backup) and check the volume before starting. Compose prefixes volume names with the project name by default, so it won’t automatically reuse the `kanbalone-data` volume from the `docker run` example.

This command uses [port 3457 on your computer](http://127.0.0.1:3457). Keep the `127.0.0.1:` prefix when changing the port.

**Bash / Zsh**

```bash
KANBAN_PORT=127.0.0.1:3457 docker compose -f docker-compose.image.yml up
```

**PowerShell**

```powershell
$env:KANBAN_PORT = '127.0.0.1:3457'
docker compose -f docker-compose.image.yml up
```

If you use a reverse proxy, check the [public origin setting](./ai-api-guide.md#browser-origin-policy) before starting.

## Work with AI or scripts

[API guide](./ai-api-guide.md) · [API examples](./api-examples.md) · [Data model](./concepts.md)
