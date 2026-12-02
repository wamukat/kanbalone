# OpenAPI request bounds

Baseline `113e7406a29ed47135e6101fd019d8d7102c7ce9`. The comparison used the validators from a Fastify app with an in-memory SQLite database and no provider adapters. OpenAPI was bundled with Redocly and request schemas were compiled with Ajv 2020. The initial inventory has 91 API operations and 40 registered JSON body schemas.

| Request field | Boundary observed on the server | OpenAPI change and regression check |
| --- | --- | --- |
| Board and tag names, board lane names, transition names, ticket titles, comments and structured events | Empty strings fail the registered schema for these fields. | Specify `minLength: 1` in the request. The representative schema and API tests use empty input and valid controls. |
| Remote import and external reference input | Specified provider keys, URLs and descriptive strings in these requests have the registered nonempty constraint. | Describe that constraint without adding URI parsing rules or restricting providers to an enum. |
| Create, update, preview, move, reorder, bulk operations and tag reasons | The affected IDs must be positive. Position zero, nullable parents and relations, and empty selections remain valid where permitted. | Apply the minimum to the relevant ID, including array items or only the integer branch of a nullable field. Exercise both the rejected boundary and the unchanged compatible values. |
| Custom View request IDs and versions, Task ticket path IDs | The safe integer bound is inclusive at `9007199254740991`. | Add a request overlay for Custom View definitions, a separate path parameter for routes using safe ticket IDs, and the version limits. The shared Custom View response retains its existing definition. |
| Board, lane, tag, ticket and comment path IDs, ticket list `lane_id` and external reference refresh `kind` | The path and query validators convert textual numbers before applying the relevant bound. Refresh requires the same `kind` pattern as other external reference operations. | Describe those URL bounds and the pattern. Preserve the Boolean contract for query flags such as `resolved=false`. |
| Task Markdown and operation updater | A lone UTF-16 surrogate is invalid. A valid emoji is accepted. | Apply request-only Unicode rules for both inputs. Check the two values in OpenAPI and through the request handlers. |

The baseline schema comparison found 87 body mismatches on 24 operations. The cases covered 41 minimum lengths, 33 minimum numbers and 13 maximum numbers. The URL comparison confirmed 83 mismatches, counting each operation and field separately: 70 path minima, 9 path maxima, 1 path pattern, 1 query minimum and 2 query maxima. The runtime validator received textual values for the URL checks. For the five Boolean query schema syntax differences, OpenAPI's Boolean type describes the same `true` and `false` values on the wire.

The valid control values passed both validators before and after the documentation change. A single replacement per case produced a boundary value rejected at runtime and accepted by the baseline OpenAPI schema. The updated OpenAPI schema rejects all 87 body and all 83 URL boundary values. Comparing the bundled documents also confirmed that the shared response and export schemas and the response definitions on individual operations are unchanged.

Reproduce the regression checks from the repository root with the project's Node version:

```sh
node --import tsx --test test/api-request-schema.test.ts test/app-request-validation.test.ts
```

The first test checks representative valid and invalid inputs with both validators and checks the shared response shape. The second sends representative requests to the isolated app and compares board export, ticket and activity before and after rejected values. It also verifies current and unversioned board imports and tests the manual Unicode validation.

These checks do not cover every parser rule. Trimming, combinations of fields, database ownership and existence checks, and format-specific rules for imported boards and attachments are separate. Optional updater metadata on routes without a body schema still uses its existing handler. Neither that compatibility behavior nor response constraints were changed here.

## Portable board lane follow-up

Baseline `9548f6122203bfb85d14bb1e5c2fc70b434902f6` required `isCompletionLane` in the import schema even though the parser accepts its omission. The request now uses a separate lane schema for unversioned imports and formats 2, 3 and 4. A supplied value must be Boolean. The shared lane response and both the versioned and legacy export schemas still require the field. The version, Group, Task and attachment format rules retain their existing conditions.

The portable import case in `test/api-request-schema.test.ts` runs the bundled OpenAPI and the isolated API on the same fixture in all four formats. The explicit `true` control uses a resolved ticket and the explicit `false` control uses an unresolved ticket. Both remain in their original lane after import. Omitting the flag leaves the original lane regular and moves the resolved ticket to a separate completion lane. The unversioned fixture uses the older `isCompleted` field to check that migration path. For all four formats, null and a string return 400 and the list of stored boards is unchanged. The schema checks also require a Boolean in lane and export outputs and retain the existing format 2 manifest ban, format 3 manifest requirement and format 4 Task state requirement.

This follow-up covers the completion flag. It does not equate the whole import schema with the parser, which also checks references, integrity and format-specific data before committing.
