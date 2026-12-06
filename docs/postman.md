# Test the Instagram import API with Postman

## Start the backend

Run the backend from the `backend` directory:

```sh
cargo run
```

The service reads `PORT` from `backend/.env`; if it is not set, it listens on
port `3000`. For example, with `PORT=8080`, the base URL is
`http://localhost:8080`.

## Import Instagram data

1. In Postman, create a **POST** request to
   `http://localhost:8080/api/v1/imports/instagram` (replace `8080` if using a
   different port).
2. Select **Body** → **form-data**.
3. Add these two rows and set each row's type to **File**:

   | Key | Value |
   | --- | --- |
   | `saved_posts` | Select the Instagram `saved_posts.json` export file |
   | `saved_collections` | Select the Instagram `saved_collections.json` export file |

4. Send the request. Postman sets the multipart content type automatically; do
   not manually add a `Content-Type` header.

On success, the response is JSON similar to:

```json
{
  "id": "import-batch-uuid",
  "platform": "instagram",
  "status": "completed",
  "total_items": 370,
  "total_collections": 6,
  "imported_items": 370,
  "imported_collections": 6,
  "discrepancies": [],
  "error_message": null,
  "started_at": "2026-12-06T22:00:00Z",
  "completed_at": "2026-12-06T22:00:01Z"
}
```

Counts depend on the export. `discrepancies` lists collection members not
present in the master saved-post file; they are reported rather than imported
as saved items.

## Retrieve an import result

Copy the `id` from the import response and send a **GET** request:

```text
http://localhost:8080/api/v1/imports/{id}
```

For example:

```text
http://localhost:8080/api/v1/imports/123e4567-e89b-12d3-a456-426614174000
```

The response contains the same batch status and result fields. An unknown ID
returns `404 Not Found`.

## Errors and troubleshooting

- `422 Unprocessable Entity`: a required file is missing, JSON is invalid, or
  the export structure is not an array of Instagram records. The response
  includes the failed batch ID and an `error` message.
- `400 Bad Request`: the multipart request is malformed or contains duplicate
  upload fields.
- `500 Internal Server Error`: the database or import persistence failed. Check
  the backend terminal and verify `DATABASE_URL` and PostgreSQL are available.
- Confirm that startup prints `Connected to PostgreSQL database.` before
  testing requests.
