# Connect and prepare writes

Check the server response first. If a write fails, review the input and preconditions before retrying.

Adjust the server address and IDs for your installation.

## Check server health

```bash
curl -s http://127.0.0.1:3000/api/health
```

## Discover the running API

Read `GET /api/docs` for a JSON index with links and pagination guidance. Import `GET /openapi.json` into OpenAPI tools for the running server's operations and schemas. Its version matches `GET /api/meta`, which also exposes both URLs under `api`. On older instances without these endpoints, use the OpenAPI file from the matching release tag.

Schema validation returns HTTP 400 with `code: "VALIDATION_ERROR"`. Read `details.location` for the request part and `details.issues` for JSON Pointer paths and failed rules. For example, a board ticket list with `limit=500` returns a query issue with `path: "/limit"`, `keyword: "maximum"` and `expected: { "maximum": 200 }`. Correct the input before retrying. JSON parsing errors use `INVALID_JSON`. Existing operation errors can still contain only `error` or use a different code.

## Set the request content type

Send `Content-Type: application/json` when sending a JSON body. Omit it for bodyless GET / DELETE requests. DELETE endpoints that do not require a body also accept an empty body with this header. Empty bodies on POST / PATCH endpoints that require a body, and malformed JSON bodies, return 400.

<a id="write-conditions"></a>
## Preconditions for writes

Read the data you intend to edit and send its quoted `ETag` as `If-Match` with the write. Ticket, Task, Group, Custom View and comment lists expose the same write validator in each item's `etag`. Ticket tags cover editable fields, relation IDs, board and archive generation. Comments, Tasks and activity can change independently.

| Condition | Operations |
| --- | --- |
| Required | Ticket archive/restore and full child-set replacement, Task body edit and delete, Group edit and delete, Custom View replace and delete, completion and progress-excluded lane selections |
| Optional for compatibility | Other ticket PATCH, transition and delete, completion-only Task PATCH, comment PATCH and delete |

A stale `If-Match` returns 412. Missing required conditions return 428. Stale legacy fields such as `expectedRevision` can return 409 depending on the operation. `If-Match: *` cannot verify a version. Send any required confirmation tokens for Group or parent changes separately.

<a id="install-skill"></a>
## Install the Codex Skill

Kanbalone ships with a Codex skill for API-only kanban operations at `skills/kanbalone-api`.

Install it from a repository checkout:

```bash
mkdir -p "${CODEX_HOME:-$HOME/.codex}/skills"
cp -R skills/kanbalone-api "${CODEX_HOME:-$HOME/.codex}/skills/"
```

If you use only the Docker image, run this on the computer running Codex. It uses `jq` to read the running Kanbalone version and fetch the matching release. Adjust `BASE` for your installation.

```bash
(
  set -eo pipefail
  BASE=http://127.0.0.1:3000
  version=$(curl -fsS "$BASE/api/meta" | jq -er '.version | select(test("^[0-9]+[.][0-9]+[.][0-9]+(-[0-9A-Za-z.-]+)?$"))')
  tmpdir=$(mktemp -d)
  trap 'rm -rf "$tmpdir"' EXIT
  curl -fsSL "https://github.com/wamukat/kanbalone/archive/refs/tags/v$version.tar.gz" \
    | tar -xz -C "$tmpdir" "kanbalone-$version/skills/kanbalone-api"
  mkdir -p "${CODEX_HOME:-$HOME/.codex}/skills"
  cp -R "$tmpdir/kanbalone-$version/skills/kanbalone-api" "${CODEX_HOME:-$HOME/.codex}/skills/"
)
```

The skill is installed on the host because Codex runs outside the Kanbalone container. It then talks to the running Kanbalone API over HTTP.

The bundled API helper accepts repeatable `--header 'Name: Value'` options alongside a JSON argument, piped JSON, or a Markdown `--body-file`. Names are case-insensitive, and the last value replaces earlier values and any helper default for that name. The defaults are `Accept: application/json` and, when there is a body, `Content-Type: application/json`. Custom headers are sent only on the initial request. See the [Group deletion example](./api-groups.md#edit-or-delete-a-group) for `If-Match`.

[All API examples](./api-examples.md)
