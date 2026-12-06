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

Run parser and backend tests with:

```sh
cargo test
```