# Comment preconditions

The baseline at `0ab22a95c150028bb934ce7561c7369d9ac28414` lets two clients read the same comment and both write updates. The second write can overwrite the first. Clients can now send the single-comment ETag in If-Match to make the write conditional on the reviewed representation. GET and HEAD also evaluate If-Match. The ETag hashes the complete UTF-8 JSON returned by GET, including the body, rendered Markdown and remote sync state. The comment and sync row are read in one snapshot.

| Scenario | Expected result and verification |
| --- | --- |
| Two clients submit different updates with the same tag | Using separate app instances on one SQLite file, one succeeds and the other receives 412. The persisted body is the successful update. Reusing the old tag to edit or delete fails without changing the comment, history or board export. |
| Comment deleted before another write | Wildcard deletion of an existing comment succeeds. Subsequent valid guarded calls return 404 and leave the stored state unchanged. |
| Failure during an accepted update or delete | A synthetic activity trigger aborts the write. The API returns a generic 500. The comment, ETag, history and export remain unchanged. |
| GET, HEAD and header variants | The GET response bytes match the documented digest. HEAD returns the same ETag and no body. Lists can contain quoted commas or empty elements. Weak tags do not match. Invalid syntax returns 400 and wildcard checks existence. |
| Reopen or restore identical content | Reopening the database preserves the tag. Restoring the same JSON or saving the same content keeps the same tag, so it does not serve as an operation ID or change counter. |
| Existing or read-only calls | Header-free comment writes still work. Mocked remote sync changes the validator even with an unchanged body, and read-only mutations still return 400 before comparing a valid stale tag. |
| Guarded deletion races | Two app instances sharing one SQLite file submit edit/delete in both submission orders and delete/delete with the same reviewed ETag. One mutation commits: an edit winner leaves a stale delete at 412; a deletion winner leaves the other request at 404. Exactly one update/deletion activity is recorded. Repeating the requests leaves every table, including sequences, unchanged, and reopening preserves the result. |

Reproduce with the project's Node version:

```sh
node --import tsx --test test/app-comment-preconditions.test.ts test/app-comment-resource.test.ts
```

The tests use synthetic comments, isolated databases and a mock provider. Race assertions accept either valid serialization order; they do not establish fairness or scheduling across operating-system processes. They do not assess browser editing with If-Match, other conditional HTTP headers, or every deployment proxy. The existing browser editor does not send the header. The [HTTP precondition rules](https://www.rfc-editor.org/rfc/rfc9110.html#section-13.1.1) describe strong comparison and [the order of request checks](https://www.rfc-editor.org/rfc/rfc9110.html#section-13.2.1) explains why normal missing and read-only errors still take precedence over a valid but stale condition.
