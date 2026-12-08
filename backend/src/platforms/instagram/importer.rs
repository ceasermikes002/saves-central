//! Transactional persistence for parsed Instagram exports.

use super::model::{InstagramImport, SavedItem};
use chrono::{DateTime, Utc};
use serde_json::Value;
use sqlx::PgPool;
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

/// Builds a per-user advisory lock key shared with collection mutation endpoints to serialize
/// collection creation, renaming, and import reconciliation without blocking other users.
pub fn instagram_collections_lock_key(user_id: i64) -> String {
    format!("saves_central:instagram_collections:{user_id}")
}

/// Number of `saved_items` rows upserted per PostgreSQL `UNNEST` batch.
/// Keeps query payloads manageable even when raw JSONB export records are large.
const ITEM_UPSERT_CHUNK_SIZE: usize = 500;

/// Number of `saved_item_collections` memberships inserted per `UNNEST` batch.
const MEMBERSHIP_UPSERT_CHUNK_SIZE: usize = 1_000;

/// Upserts imported posts and collections, links memberships, and completes the batch.
///
/// Uses chunked `UNNEST` batch statements so large exports (tens of thousands of posts / 200+ MB
/// JSON files) complete in a handful of database round-trips rather than one query per row.
/// Manual collection assignments (`source = 'manual'`) are preserved across re-imports.
pub async fn persist(
    pool: &PgPool,
    user_id: i64,
    batch_id: Uuid,
    import: InstagramImport,
) -> Result<(), sqlx::Error> {
    let total_items = i32::try_from(import.items.len())
        .map_err(|error| sqlx::Error::Protocol(error.to_string()))?;
    let total_collections = i32::try_from(import.collections.len())
        .map_err(|error| sqlx::Error::Protocol(error.to_string()))?;
    let discrepancies = Value::Array(import.discrepancies);

    let mut transaction = pool.begin().await?;
    let lock_key = instagram_collections_lock_key(user_id);
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(&lock_key)
        .execute(&mut *transaction)
        .await?;

    let mut item_ids = HashMap::with_capacity(import.items.len());
    let mut remaining_items = import.items.into_iter();
    loop {
        let chunk: Vec<SavedItem> = remaining_items
            .by_ref()
            .take(ITEM_UPSERT_CHUNK_SIZE)
            .collect();
        if chunk.is_empty() {
            break;
        }

        let len = chunk.len();
        let mut ids = Vec::with_capacity(len);
        let mut identity_keys = Vec::with_capacity(len);
        let mut external_ids: Vec<Option<String>> = Vec::with_capacity(len);
        let mut urls = Vec::with_capacity(len);
        let mut canonical_urls = Vec::with_capacity(len);
        let mut captions: Vec<Option<String>> = Vec::with_capacity(len);
        let mut titles: Vec<Option<String>> = Vec::with_capacity(len);
        let mut hashtags_json: Vec<Value> = Vec::with_capacity(len);
        let mut owner_names: Vec<Option<String>> = Vec::with_capacity(len);
        let mut owner_usernames: Vec<Option<String>> = Vec::with_capacity(len);
        let mut owner_urls: Vec<Option<String>> = Vec::with_capacity(len);
        let mut saved_ats: Vec<Option<DateTime<Utc>>> = Vec::with_capacity(len);
        let mut raw_datas: Vec<Value> = Vec::with_capacity(len);

        for item in chunk {
            ids.push(Uuid::new_v4());
            identity_keys.push(item.identity_key);
            external_ids.push(item.external_id);
            urls.push(item.url);
            canonical_urls.push(item.canonical_url);
            captions.push(item.caption);
            titles.push(item.title);
            hashtags_json.push(Value::Array(
                item.hashtags.into_iter().map(Value::String).collect(),
            ));
            owner_names.push(item.owner_name);
            owner_usernames.push(item.owner_username);
            owner_urls.push(item.owner_url);
            saved_ats.push(item.saved_at);
            raw_datas.push(item.raw_data);
        }

        // Pass per-row hashtags as `jsonb[]` rather than `text[][]` because PostgreSQL
        // multidimensional arrays require uniform inner lengths across all rows.
        let upserted: Vec<(String, Uuid)> = sqlx::query_as(
            r#"
            INSERT INTO saved_items (
                id, user_id, platform, identity_key, external_id, url, canonical_url,
                caption, title, hashtags, owner_name, owner_username, owner_url,
                saved_at, raw_data
            )
            SELECT
                u.id,
                $1,
                'instagram',
                u.identity_key,
                u.external_id,
                u.url,
                u.canonical_url,
                u.caption,
                u.title,
                COALESCE(ARRAY(SELECT jsonb_array_elements_text(u.hashtags_json)), '{}'::text[]),
                u.owner_name,
                u.owner_username,
                u.owner_url,
                u.saved_at,
                u.raw_data
            FROM UNNEST(
                $2::uuid[],
                $3::text[],
                $4::text[],
                $5::text[],
                $6::text[],
                $7::text[],
                $8::text[],
                $9::jsonb[],
                $10::text[],
                $11::text[],
                $12::text[],
                $13::timestamptz[],
                $14::jsonb[]
            ) AS u(
                id, identity_key, external_id, url, canonical_url,
                caption, title, hashtags_json, owner_name, owner_username,
                owner_url, saved_at, raw_data
            )
            ON CONFLICT (user_id, platform, identity_key) DO UPDATE SET
                external_id = COALESCE(EXCLUDED.external_id, saved_items.external_id),
                url = EXCLUDED.url,
                canonical_url = EXCLUDED.canonical_url,
                caption = COALESCE(EXCLUDED.caption, saved_items.caption),
                title = COALESCE(EXCLUDED.title, saved_items.title),
                hashtags = CASE WHEN cardinality(EXCLUDED.hashtags) > 0
                    THEN EXCLUDED.hashtags ELSE saved_items.hashtags END,
                owner_name = COALESCE(EXCLUDED.owner_name, saved_items.owner_name),
                owner_username = COALESCE(EXCLUDED.owner_username, saved_items.owner_username),
                owner_url = COALESCE(EXCLUDED.owner_url, saved_items.owner_url),
                saved_at = COALESCE(EXCLUDED.saved_at, saved_items.saved_at),
                raw_data = EXCLUDED.raw_data,
                updated_at = NOW()
            RETURNING identity_key, id
            "#,
        )
        .bind(user_id)
        .bind(&ids)
        .bind(&identity_keys)
        .bind(&external_ids)
        .bind(&urls)
        .bind(&canonical_urls)
        .bind(&captions)
        .bind(&titles)
        .bind(&hashtags_json)
        .bind(&owner_names)
        .bind(&owner_usernames)
        .bind(&owner_urls)
        .bind(&saved_ats)
        .bind(&raw_datas)
        .fetch_all(&mut *transaction)
        .await?;

        for (identity_key, item_id) in upserted {
            item_ids.insert(identity_key, item_id);
        }
    }

    // Only clear import-sourced memberships so manual categorization done in the app survives re-imports.
    let imported_item_ids: Vec<Uuid> = item_ids.values().copied().collect();
    for chunk in imported_item_ids.chunks(MEMBERSHIP_UPSERT_CHUNK_SIZE) {
        sqlx::query(
            r#"
            DELETE FROM saved_item_collections
            WHERE saved_item_id = ANY($1)
              AND source = 'import'
            "#,
        )
        .bind(chunk)
        .execute(&mut *transaction)
        .await?;
    }

    let mut seen_collection_ids = HashSet::with_capacity(import.collections.len());
    for collection in import.collections {
        // Match exact name first, then case-insensitively so an existing manual collection
        // (e.g. "travel") merges cleanly when Instagram exports "Travel".
        let existing_id: Option<Uuid> = sqlx::query_scalar(
            r#"
            SELECT id
            FROM collections
            WHERE user_id = $1
              AND platform = 'instagram'
              AND (name = $2 OR lower(name) = lower($2))
            ORDER BY (name = $2) DESC, (source = 'import') DESC, created_at ASC
            LIMIT 1
            "#,
        )
        .bind(user_id)
        .bind(&collection.name)
        .fetch_optional(&mut *transaction)
        .await?;

        let collection_id: Uuid = if let Some(existing_id) = existing_id {
            sqlx::query_scalar(
                r#"
                UPDATE collections
                SET name = $3,
                    source = 'import',
                    source_name = $4,
                    type = COALESCE($5, type),
                    privacy = COALESCE($6, privacy),
                    updated_at_source = COALESCE($7, updated_at_source),
                    raw_data = $8,
                    updated_at = NOW()
                WHERE id = $1 AND user_id = $2
                RETURNING id
                "#,
            )
            .bind(existing_id)
            .bind(user_id)
            .bind(collection.name)
            .bind(collection.source_name)
            .bind(collection.collection_type)
            .bind(collection.privacy)
            .bind(collection.updated_at_source)
            .bind(collection.raw_data)
            .fetch_one(&mut *transaction)
            .await?
        } else {
            sqlx::query_scalar(
                r#"
                INSERT INTO collections (
                    id, user_id, platform, name, source, source_name, type, privacy, updated_at_source, raw_data
                )
                VALUES ($1, $2, 'instagram', $3, 'import', $4, $5, $6, $7, $8)
                ON CONFLICT (user_id, platform, name) DO UPDATE SET
                    source = 'import',
                    source_name = EXCLUDED.source_name,
                    type = COALESCE(EXCLUDED.type, collections.type),
                    privacy = COALESCE(EXCLUDED.privacy, collections.privacy),
                    updated_at_source = COALESCE(EXCLUDED.updated_at_source, collections.updated_at_source),
                    raw_data = EXCLUDED.raw_data,
                    updated_at = NOW()
                RETURNING id
                "#,
            )
            .bind(Uuid::new_v4())
            .bind(user_id)
            .bind(collection.name)
            .bind(collection.source_name)
            .bind(collection.collection_type)
            .bind(collection.privacy)
            .bind(collection.updated_at_source)
            .bind(collection.raw_data)
            .fetch_one(&mut *transaction)
            .await?
        };
        seen_collection_ids.insert(collection_id);

        // Deduplicate member item IDs before batch-inserting so ON CONFLICT DO UPDATE never
        // touches the same (saved_item_id, collection_id) pair twice in one statement.
        let mut seen_members = HashSet::with_capacity(collection.item_keys.len());
        let member_ids: Vec<Uuid> = collection
            .item_keys
            .into_iter()
            .filter_map(|identity_key| item_ids.get(&identity_key).copied())
            .filter(|item_id| seen_members.insert(*item_id))
            .collect();

        for chunk in member_ids.chunks(MEMBERSHIP_UPSERT_CHUNK_SIZE) {
            sqlx::query(
                r#"
                INSERT INTO saved_item_collections (saved_item_id, collection_id, source)
                SELECT item_id, $1, 'import'
                FROM UNNEST($2::uuid[]) AS item_id
                ON CONFLICT (saved_item_id, collection_id) DO UPDATE
                SET source = 'import'
                "#,
            )
            .bind(collection_id)
            .bind(chunk)
            .execute(&mut *transaction)
            .await?;
        }
    }

    // Reconcile previously imported collections that were deleted or renamed on Instagram.
    let seen_ids: Vec<Uuid> = seen_collection_ids.into_iter().collect();
    sqlx::query(
        r#"
        DELETE FROM saved_item_collections sic
        USING collections c
        WHERE sic.collection_id = c.id
          AND c.user_id = $1
          AND c.platform = 'instagram'
          AND c.source = 'import'
          AND NOT (c.id = ANY($2))
          AND sic.source = 'import'
        "#,
    )
    .bind(user_id)
    .bind(&seen_ids)
    .execute(&mut *transaction)
    .await?;

    let pruned_collections = sqlx::query(
        r#"
        DELETE FROM collections c
        WHERE c.user_id = $1
          AND c.platform = 'instagram'
          AND c.source = 'import'
          AND NOT (c.id = ANY($2))
          AND NOT EXISTS (
              SELECT 1
              FROM saved_item_collections sic
              WHERE sic.collection_id = c.id
                AND sic.source = 'manual'
          )
        "#,
    )
    .bind(user_id)
    .bind(&seen_ids)
    .execute(&mut *transaction)
    .await?
    .rows_affected();

    // If a removed/renamed Instagram collection still holds manually-moved items, demote it
    // to 'manual' so those items stay organized and the collection becomes manageable in-app.
    let demoted_collections = sqlx::query(
        r#"
        UPDATE collections c
        SET source = 'manual',
            updated_at = NOW()
        WHERE c.user_id = $1
          AND c.platform = 'instagram'
          AND c.source = 'import'
          AND NOT (c.id = ANY($2))
        "#,
    )
    .bind(user_id)
    .bind(&seen_ids)
    .execute(&mut *transaction)
    .await?
    .rows_affected();

    let discrepancy_count = discrepancies.as_array().map_or(0, Vec::len);
    sqlx::query(
        r#"
        UPDATE import_batches
        SET status = 'completed', total_items = $3, total_collections = $4,
            imported_items = $3, imported_collections = $4,
            discrepancies = $5, completed_at = NOW()
        WHERE id = $1 AND user_id = $2
        "#,
    )
    .bind(batch_id)
    .bind(user_id)
    .bind(total_items)
    .bind(total_collections)
    .bind(discrepancies)
    .execute(&mut *transaction)
    .await?;

    transaction.commit().await?;
    tracing::info!(
        %batch_id,
        user_id,
        imported_items = total_items,
        imported_collections = total_collections,
        discrepancies = discrepancy_count,
        pruned_collections,
        demoted_collections,
        "Persisted Instagram import batch"
    );
    Ok(())
}
