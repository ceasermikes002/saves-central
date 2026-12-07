# Saves Assistant backend

The backend exposes a PostgreSQL-backed Instagram export importer.

## Run

Set `DATABASE_URL` to a PostgreSQL database URL. On startup, the service applies
the SQL migrations in `migrations/`. The HTTP port defaults to `3000` and can be
overridden with `PORT`.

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

`GET /api/v1/collections` lists collections and their saved-post counts,
including an `Other` category for posts that are not in any collection. Use
the `other` ID like a collection ID to browse those posts.
`GET /api/v1/collections/{id}/items?page=1&per_page=20` returns that
collection's posts, including the original URL, normalized `canonical_url`,
metadata, and original export record. Use `canonical_url` as the Instagram
embed permalink. Captions are repaired when recognizable Latin-1 or
Windows-1252 mojibake is detected; `raw_data` retains the source export text.
`per_page` defaults to 20 and is limited to 100.

Run parser and backend tests with:

```sh
cargo test
```