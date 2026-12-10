# Frontend integration guide

This guide covers connecting the Next.js frontend to the backend's
multi-platform collections API (`?platform=instagram|x`, defaulting to
`instagram`), rendering saved Reels with Instagram's embed script, and
displaying the associated post metadata. All library endpoints require an
authenticated `rs_auth_session` cookie (forwarded automatically by the
frontend's same-origin proxy handlers under `frontend/app/api/v1/**`).

## Local development

The Next.js development server uses port `3000` by default, as does the backend.
Run the backend on another port, for example:

```sh
cd backend
PORT=8080 cargo run
```

The backend binds to `0.0.0.0`, so the frontend can reach it at
`http://localhost:8080` during local development.

The backend does not currently configure CORS. Before making requests directly
from browser code to a different origin, either configure the backend to allow
the frontend's origin or proxy API requests through a same-origin Next.js route.
The same-origin proxy option avoids exposing backend deployment details in
browser code. If cross-origin requests are enabled, allow only the frontend
origins that need access.

## API endpoints

### List collections

```http
GET /api/v1/collections?platform=instagram
```

Pass `?platform=instagram` (default) or `?platform=x`. The response is an array of collection summaries:

```json
[
  {
    "id": "collection-uuid",
    "name": "Design ideas",
    "source_name": "Design ideas",
    "source": "import",
    "collection_type": "Default",
    "privacy": "Private",
    "item_count": 12,
    "imported_item_count": 10,
    "manual_item_count": 2
  }
]
```

Use the collection `id` for the items request. Display `name` in the
collection selector, and use `item_count` for an item count if the UI needs it.
`source` is `"import"`, `"manual"`, or `"virtual"` (for `"other"`). When a
collection has both `imported_item_count > 0` and `manual_item_count > 0`, the
UI can display nested branches filtered with `?source=import` and
`?source=manual`. The synthetic `"other"` entry is omitted when no unassigned
posts remain.

### Get a page of saved items

```http
GET /api/v1/collections/{collectionId}/items?page=1&per_page=20
```

`page` starts at 1. `per_page` defaults to 20 and must be between 1 and 100.
Optional query parameters:
- `cursor` — keyset cursor from `pagination.next_cursor` (cannot be combined with `page > 1`), useful when moving posts out of `"other"` without skipping items.
- `source` — `"import"` or `"manual"` to filter a collection's items by branch (not valid for `"other"`).
- `q` — case-insensitive search across caption, title, owner name/username, and hashtags.

The response includes the selected collection, the page of saved posts, and
pagination totals:

```json
{
  "collection": {
    "id": "collection-uuid",
    "name": "Design ideas",
    "source_name": "Design ideas",
    "source": "import",
    "collection_type": "Default",
    "privacy": "Private",
    "updated_at_source": null,
    "imported_item_count": 10,
    "manual_item_count": 2
  },
  "items": [
    {
      "id": "saved-item-uuid",
      "external_id": "Deq1nUPMqtr",
      "url": "https://www.instagram.com/reel/Deq1nUPMqtr/",
      "canonical_url": "https://www.instagram.com/reel/Deq1nUPMqtr/",
      "caption": "🚀 A sample caption",
      "title": null,
      "hashtags": ["tryholoai"],
      "owner_name": "Holo",
      "owner_username": "tryholo.ai",
      "owner_url": "https://www.instagram.com/tryholo.ai/",
      "saved_at": "2026-12-05T13:22:15Z",
      "membership_source": "import",
      "raw_data": {}
    }
  ],
  "pagination": {
    "page": 1,
    "per_page": 20,
    "total_items": 12,
    "total_pages": 1,
    "next_cursor": null,
    "has_more": false
  }
}
```

### Manage manual collections and `"Other"` items

- `POST /api/v1/collections` with `{ "name": "New Category" }` creates a manual
  collection (`201 Created`). Returns `400` for empty/overlong/reserved names or
  names containing emojis, and `409 Conflict` (with `conflicting_collection`) if
  the name matches or is too similar to an existing collection.
- `PATCH /api/v1/collections/{id}` with `{ "name": "Renamed" }` renames a manual
  collection (`403` for exported collections or `"other"`).
- `DELETE /api/v1/collections/{id}` deletes a manual collection (`403` for
  exported collections or `"other"`); items with no remaining collection return
  to `"other"`.
- `POST /api/v1/collections/{id}/items` with `{ "item_ids": ["uuid"] }` moves
  one or more unassigned (`"other"`) posts into `{id}` atomically (`409` if any
  item already belongs to a collection).
- `DELETE /api/v1/collections/{id}/items/{itemId}` undoes a manual assignment
  (`403` if `membership_source` is `"import"`).
- `POST /api/v1/items/{itemId}/move` with
  `{ "from_collection_id": "uuid", "to_collection_id": "uuid" }` moves a
  manually-assigned post to a different collection (`403` if imported).

The `raw_data` object is retained source-export data; use the normalized fields
for routine display. Use `canonical_url` as the permalink when embedding or
linking to a post. `url` preserves the URL as it appeared in the export.

## Frontend data flow

1. Load collections from `/api/v1/collections`.
2. Select a collection and request its first items page.
3. Keep the returned `items` array and `pagination` together. When the selected
   collection changes, reset to page 1 and discard the prior collection's items.
4. Render the selected post using its `canonical_url`; display its caption,
   owner, hashtags, and saved date from the same item.
5. Use the `pagination` values to disable navigation at the first and last
   items or pages. Fetch a new page when page-based navigation reaches the end
   of the currently loaded items.

Handle loading, empty, and error states separately. In particular, a valid
collection may have no posts, and an unknown collection ID returns `404`.
Validate API responses and show request failures in the UI rather than
silently presenting stale posts as the selected collection's contents.

## Rendering the Instagram embed

The frontend embeds the selected Instagram post in an iframe using its
permalink with `/embed` appended, for example:

```html
<iframe
  src="https://www.instagram.com/reel/Deq1nUPMqtr/embed"
  title="Instagram Reel"
  allow="autoplay; clipboard-write; encrypted-media; picture-in-picture; web-share"
  allowfullscreen
></iframe>
```

Replace the iframe when the selected post changes and keep an ordinary link to
the post as a fallback. Instagram controls embed availability and content; an
embed URL does not guarantee that the post is public or available.

## Platform-specific frontend architecture

The application registers a separate library component for each social
platform. Instagram's response parsing lives in its own adapter; its API fields,
embed URL rules, and post renderer are not shared as assumptions with TikTok or
X. Adapters may map their own API response into the shared collection/page UI
contract, or use a platform-specific browsing component when their API does not
fit that model. See the [frontend README](../frontend/README.md#platform-integrations)
for the extension points.

## Caption encoding

The backend repairs recognizable Latin-1 or Windows-1252 mojibake in the
normalized `caption` during import. It preserves the original export record in
`raw_data`. Display `caption`; do not attempt another client-side encoding
repair, which could corrupt valid text. Re-import existing exports after
upgrading the backend if their stored captions need to be repaired.

## Useful references

- [Backend API and run instructions](../backend/README.md)
- [Postman API walkthrough](./postman.md)
- [Frontend README](../frontend/README.md)
