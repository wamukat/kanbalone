# <img src="public/app-icon.svg" alt="App icon" width="64" height="64" align="absmiddle" hspace="6">Kanbalone

[日本語](README.ja.md) · [User guide](https://wamukat.github.io/kanbalone/en/user-guide/) · [API guide](https://wamukat.github.io/kanbalone/en/api/) · [Upgrades](https://wamukat.github.io/kanbalone/en/migration/)

Kanbalone is a local kanban board for developers working solo or with AI. Keep research and implementation notes on each ticket and pick up where you left off in your browser or AI tool.

[Import issues from GitHub, GitLab or Redmine](https://wamukat.github.io/kanbalone/en/user-guide/remote/) to keep local notes separate and send back only the comments you choose.

![A developer meetup board with four lanes](docs/assets/user-guide/en-kanban.png)

[Watch the 22-second demo](https://wamukat.github.io/kanbalone/assets/user-guide/en-demo.webp) · [Who Kanbalone helps](docs/en/product-positioning.md)

## Quick Start

Start Kanbalone with Docker. Kanbalone has no built-in authentication, so this example limits access to your computer. If you’re upgrading, [back up the database and attachments first](https://wamukat.github.io/kanbalone/en/migration/#database-and-image-backup).

```bash
docker run --rm \
  -p 127.0.0.1:3000:3000 \
  -v kanbalone-data:/app/data \
  ghcr.io/wamukat/kanbalone:v1.13.0
```

Open [Kanbalone](http://127.0.0.1:3000) in your browser and create a board. The `kanbalone-data` volume keeps your work after the container stops.

[Finish your first ticket](https://wamukat.github.io/kanbalone/en/user-guide/first-ticket/) · [Run with Docker Compose](https://wamukat.github.io/kanbalone/en/user-guide/#docker-compose) · [Install the Codex Skill](https://wamukat.github.io/kanbalone/en/api-examples/basics/#install-skill)

---

[Development guide](docs/en/developer/development.md) · [MIT license](LICENSE)
