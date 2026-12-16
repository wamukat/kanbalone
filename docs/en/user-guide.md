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
  ghcr.io/wamukat/kanbalone:v1.12.1
```

Open [Kanbalone](http://127.0.0.1:3000) in your browser. The `kanbalone-data` volume keeps your work when you recreate the container.

- [Finish your first ticket](./first-ticket.md) — Create a board and move a card

## Work with AI or scripts

[API guide](./ai-api-guide.md) · [API examples](./api-examples.md) · [Data model](./concepts.md)
