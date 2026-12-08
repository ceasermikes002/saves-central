# Saves Assistant backend

The backend exposes a PostgreSQL-backed Instagram export importer.

## Run

Set `DATABASE_URL` to a PostgreSQL database URL. On startup, the service applies
the SQL migrations in `migrations/`. The HTTP port defaults to `3000` and can be
overridden with `PORT`. The combined multipart upload limit defaults to 50 MB
and can be overridden with `MAX_IMPORT_BODY_BYTES`. Structured logs are written
to `stderr` and controlled with `RUST_LOG` (defaults to `backend=info,sqlx=warn`,
e.g. `RUST_LOG=backend=debug,sqlx=warn`).

```sh
cargo run
```

## Instagram import API

`POST /api/v1/imports/instagram` accepts `multipart/form-data` containing both
`saved_posts` and `saved_collections` JSON files. The response includes the
import batch ID, status, counts, and any collection-only discrepancies.

`GET /api/v1/imports/{id}` retrieves the result of an import attempt. Failed
validations and persistence attempts are recorded in the batch table when the
database is available. Imports use a transaction for saved items, collections,
relationships, and successful batch completion.

`GET /api/v1/collections` lists collections with total, imported, and manual
saved-post counts (`item_count`, `imported_item_count`, `manual_item_count`)
and `source` (`import`, `manual`, or `virtual`). The synthetic `Other` category
(`id: "other"`) is included only when at least one unassigned post exists.

`GET /api/v1/collections/{id}/items?page=1&per_page=20` returns a collection's
posts, including the original URL, normalized `canonical_url`, metadata,
`membership_source` (`import`, `manual`, or `null` for `other`), and original
export record. Optional query parameters: `cursor` (keyset cursor from
`pagination.next_cursor` for drift-free browsing while moving items out of
`other`), `source` (`import` or `manual`, for viewing branches of a merged
collection), and `q` (case-insensitive search across caption, title, owner, and
hashtags). Use `canonical_url` as the Instagram embed permalink. Captions are
repaired when recognizable Latin-1 or Windows-1252 mojibake is detected;
`raw_data` retains the source export text. `per_page` defaults to 20 and is
limited to 100.

## Organizing unassigned (`Other`) posts

Exported Instagram collections (`source: "import"`) cannot be renamed or
deleted, and their imported memberships cannot be removed. Unassigned posts in
`Other` can be organized into existing or newly created manual collections:

- `POST /api/v1/collections` — create a manual collection (`{ "name": "..." }`).
  Emojis, reserved names (`other`, `uncategorized`, `unassigned`), and names
  matching or too similar to an existing collection are rejected.
- `PATCH /api/v1/collections/{id}` — rename a manual collection (same name
  validation rules).
- `DELETE /api/v1/collections/{id}` — delete a manual collection; posts with no
  other collection return to `Other`.
- `POST /api/v1/collections/{id}/items` — atomically move one or more unassigned
  (`Other`) posts (`{ "item_ids": ["..."] }`) into the target collection.
- `DELETE /api/v1/collections/{id}/items/{item_id}` — undo a manual move,
  returning the post to `Other` (blocked for imported memberships).
- `POST /api/v1/items/{item_id}/move` — reassign a manually-moved post to a
  different collection (`{ "from_collection_id": "...", "to_collection_id": "..." }`).

Run parser and backend tests with:

```sh
cargo test
```