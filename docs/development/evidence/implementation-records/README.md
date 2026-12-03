# Implementation records

The captures use the same synthetic ticket and completion report text in isolated instances. They were taken on 2026-12-04 at 1440 × 1000 in Chromium using English and the light theme. The baseline is v1.9.1, commit `2bf54d11fb483a64b39608f4e074ca2ab09b7a50`. The candidate image uses the implementation-records change on that base, with UI controller SHA-256 `50fe6d591487262acc930c07c84df4fc610ce3dd1cd4adc9e52fab7f5d5e9caa`. The image predates a fix to attachment-replacement error handling. The successful review path shown is unchanged.

| State | Capture |
| --- | --- |
| Before: open the ticket and read its completion comment. The comment has no implementation record link. | ![Before, completion comment](before-en.png) |
| After: follow the link in the corresponding newly posted report. The record opens with the changes in view, and offers the original patch, commit ID and a way back to its comment. | ![After, saved patch opened from the comment](after-diff-en-final.png) |

The candidate has four synthetic records from API, browser, macOS and Linux posting checks. The baseline cannot contain equivalent records because it does not support the resource.

For persistence, the browser test uploads a patch with a comment, follows the comment link, downloads and compares the original bytes, reloads the ticket and follows the link again. The test also opens an older record after switching from Changes since last view to Current ticket, replays a submission after its response is lost, and switches tickets during a delayed patch read. API checks cover rollback, deduplication, independent deletion, remote comment isolation, and format 5 export/import with remapped comment IDs.

An isolated database backup was restored and served successfully. The restored API returned the same record, comment association and patch. macOS and Linux were exercised against the application API. The Windows Git Bash fixture runs in the verification workflow, with the native Windows manual check outside this evidence set.
