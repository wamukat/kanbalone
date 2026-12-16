# Docker Image Distribution Design

This document defines the Docker image distribution design for Kanbalone.

Kanbalone provides a production-oriented Dockerfile and a Docker Compose file for local deployment.

## Goals

- Provide a Docker image that runs with `docker run`.
- Keep user data outside the image and persist it through a mounted volume.
- Make the runtime image production-oriented, predictable, and reasonably small.
- Run the application as a non-root user.
- Expose a health check through the existing `GET /api/health` endpoint.
- Keep Docker Compose simple for local users.
- Publish verified images to GitHub Container Registry.

## Non-Goals

- Add authentication.
- Add multi-user deployment support.
- Add cloud-specific deployment manifests.
- Replace the local SQLite persistence model.
- Support multiple app containers sharing the same SQLite database.

Kanbalone is still intended to be a single-user, single-process app.

## Runtime Contract

The Docker image should expose the following contract.

| Item | Value |
| --- | --- |
| Container port | `3000` |
| Default host | `0.0.0.0` |
| Data directory | `/app/data` |
| Default database file | `/app/data/kanbalone.sqlite` |
| Default image attachment directory | `/app/data/attachments/` |
| Health endpoint | `GET /api/health` |

Published image:

```text
ghcr.io/wamukat/kanbalone
```

Supported environment variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `HOST` | `0.0.0.0` | Bind address inside the container. |
| `PORT` | `3000` | Application port inside the container. |
| `KANBALONE_DB_FILE` | `/app/data/kanbalone.sqlite` | SQLite database path. |

Recommended `docker run` usage:

```bash
mkdir -p data
docker run --rm \
  -p 3000:3000 \
  -v "$PWD/data:/app/data" \
  ghcr.io/wamukat/kanbalone:latest
```

When using a bind mount on Linux, the host directory must be writable by UID `1000`, the `node` user inside the image.

Recommended Docker Compose port mapping:

```yaml
name: kanbalone

services:
  kanbalone:
    # ...
    ports:
      - "${KANBAN_PORT:-3000}:3000"
    volumes:
      - kanbalone-data:/app/data

volumes:
  kanbalone-data:
```

For users who want to run the published image without building locally, use:

```bash
docker compose -f docker-compose.image.yml up
```

The container should keep `PORT=3000` by default. Users should usually change only the host-side port.

Compose should not set `container_name`. Compose project names are the standard isolation mechanism, and users can override the project name with `docker compose -p <name> up`. With the default project name, the container appears as `kanbalone-kanbalone-1` instead of an opaque random name.

Compose should default to a named volume instead of `./data:/app/data`. A bind mount is convenient for direct file access, but on Linux a missing host directory can be created as root-owned before the non-root container starts. A Docker-managed named volume avoids that first-run permission trap.

## Implemented Design

### Runtime Image

The `Dockerfile` should keep these properties.

- Add the Dockerfile syntax directive.
- Keep the existing multi-stage build.
- Build TypeScript in a build stage.
- Install only production dependencies for the runtime stage.
- Preserve compatibility with `better-sqlite3`, which uses native bindings.
- Create `/app/data`.
- Ensure `/app/data` is writable by the runtime user.
- Run as a non-root user.
- Add OCI image labels for title, description, and license.
- Add a `HEALTHCHECK` in exec form that calls `GET /api/health`.
- Keep `.dockerignore` focused so local data, test output, and development files are not sent as build context.

Acceptance criteria:

- `docker build -t kanbalone:local .` succeeds.
- `docker run --rm -p 3000:3000 -v "$PWD/data:/app/data" kanbalone:local` starts.
- `curl http://127.0.0.1:3000/api/health` returns success.
- Creating a board writes to the mounted `./data` directory.

### Compose

The Compose file should keep these properties.

- Set top-level `name: kanbalone` for predictable Compose resource names.
- Keep the service name `kanbalone`.
- Do not set `container_name`; it can collide with other Compose projects and prevents Compose from owning naming cleanly.
- Map `${KANBAN_PORT:-3000}:3000`.
- Keep `PORT: 3000` inside the container.
- Keep `KANBALONE_DB_FILE: /app/data/kanbalone.sqlite`.
- Use a named volume for default local persistence.
- Document bind mounts as an explicit option for users who want direct host-file access.
- Keep `restart: unless-stopped`.

Acceptance criteria:

- `docker compose up --build` starts the app at `http://127.0.0.1:3000`.
- `docker compose ps` shows a predictable service container name such as `kanbalone-kanbalone-1`.
- `KANBAN_PORT=3457 docker compose up --build` starts the app at `http://127.0.0.1:3457`.
- The SQLite database and image attachments are persisted in the `kanbalone-data` named volume by default.

### User Documentation

- Keep the local-only Docker command, authentication warning and storage location in the README.
- Explain Compose startup, host port changes and volume naming in the [user guide](../user-guide.md#docker-compose).
- Document backup and recovery of the database and attachments in the [migration guide](../migration-guide.md#database-and-image-backup).

Acceptance criteria:

- A user can run the app from README instructions without reading the Dockerfile.
- The persistence behavior is explicit.
- The security assumption is explicit.

### Release Publishing

CI builds and tests the image for every PR. The `Release` dry-run on `main` builds and saves the candidate. After local verification and approval, the publication run takes that exact image from the dry-run artifact and publishes it to `ghcr.io/wamukat/kanbalone`. Follow the [release guide](./release.md) for both runs.

The publication workflow creates the Git tag and the matching `vVERSION` and `VERSION` image tags. The `latest` image tag tracks stable releases. Use a version tag to pull a specific RC.

## Verification Checklist

Before considering Docker distribution complete, run:

```bash
pnpm build
pnpm test
docker build -t kanbalone:local .
docker run --rm -d \
  --name kanbalone-test \
  -p 3000:3000 \
  -v "$PWD/data:/app/data" \
  kanbalone:local
curl http://127.0.0.1:3000/api/health
docker rm -f kanbalone-test
docker compose up --build
```

For UI confidence, run the existing E2E test against the Docker-served app or keep the current Playwright web server flow as a regression check:

```bash
pnpm test:e2e
```

## Operational Notes

- Keep the SQLite database and its sibling `attachments/` directory together. The default Docker Compose setup stores both in the `kanbalone-data` named volume. With a bind mount, both live in the matching host directory.
- Use the packaged [backup and restore tool](../migration-guide.md#database-and-image-backup) to take a consistent snapshot and validate it before restoring to a new destination.
- Do not run multiple Kanbalone containers against the same SQLite file.
- Do not expose the app directly to the public internet; Kanbalone currently has no authentication.

## Platform Follow-Up

The published image is available from GHCR for `linux/amd64`. Add `linux/arm64` after verifying native dependency compatibility for `better-sqlite3` on the ARM64 runtime image.
