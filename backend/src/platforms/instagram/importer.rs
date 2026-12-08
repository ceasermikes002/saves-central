//! Transactional persistence for parsed Instagram exports.

use super::model::InstagramImport;
use serde_json::Value;
use sqlx::PgPool;
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

/// Advisory lock key shared with collection mutation endpoints to serialize
/// collection creation, renaming, and import reconciliation.
pub const INSTAGRAM_COLLECTIONS_LOCK_KEY: &str = "saves_central:instagram_collections";

/// Upserts imported posts and collections, links memberships, and completes the batch.
///
/// Manual collection assignments (`source = 'manual'`) are preserved across re-imports.
/// Exported collections matching an existing manual collection merge into it and promote
/// the collection to `'import'`, while previously exported collections absent from the new
/// export are removed if empty or demoted to `'manual'` if they still hold manual items.
pub async fn persist(
    pool: &PgPool,
    batch_id: Uuid,
    import: InstagramImport,
) -> Result<(), sqlx::Error> {
    let total_items = i32::try_from(import.items.len())
        .map_err(|error| sqlx::Error::Protocol(error.to_string()))?;
    let total_collections = i32::try_from(import.collections.len())
        .map_err(|error| sqlx::Error::Protocol(error.to_string()))?;
    let discrepancies = Value::Array(import.discrepancies);

    let mut transaction = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(INSTAGRAM_COLLECTIONS_LOCK_KEY)
        .execute(&mut *transaction)
        .await?;

    let mut item_ids = HashMap::with_capacity(import.items.len());
    for item in import.items {
        let identity_key = item.identity_key.clone();
        let item_id: Uuid = sqlx::query_scalar(
            r#"
            INSERT INTO saved_items (
                id, platform, identity_key, external_id, url, canonical_url,
                caption, title, hashtags, owner_name, owner_username, owner_url,
                saved_at, raw_data
            )
            VALUES (
                $1, 'instagram', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13
            )
            ON CONFLICT (platform, identity_key) DO UPDATE SET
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
            RETURNING id
            "#,
        )
        .bind(Uuid::new_v4())
        .bind(item.identity_key)
        .bind(item.external_id)
        .bind(item.url)
        .bind(item.canonical_url)
        .bind(item.caption)
        .bind(item.title)
        .bind(item.hashtags)
        .bind(item.owner_name)
        .bind(item.owner_username)
        .bind(item.owner_url)
        .bind(item.saved_at)
        .bind(item.raw_data)
        .fetch_one(&mut *transaction)
        .await?;
        item_ids.insert(identity_key, item_id);
    }

    // Only clear import-sourced memberships so manual categorization done in the app survives re-imports.
    let imported_item_ids: Vec<Uuid> = item_ids.values().copied().collect();
    sqlx::query(
        r#"
        DELETE FROM saved_item_collections
        WHERE saved_item_id = ANY($1)
          AND source = 'import'
        "#,
    )
    .bind(&imported_item_ids)
    .execute(&mut *transaction)
    .await?;

    let mut seen_collection_ids = HashSet::with_capacity(import.collections.len());
    for collection in import.collections {
        // Match exact name first, then case-insensitively so an existing manual collection
        // (e.g. "travel") merges cleanly when Instagram exports "Travel".
        let existing_id: Option<Uuid> = sqlx::query_scalar(
            r#"
            SELECT id
            FROM collections
            WHERE platform = 'instagram'
              AND (name = $1 OR lower(name) = lower($1))
            ORDER BY (name = $1) DESC, (source = 'import') DESC, created_at ASC
            LIMIT 1
            "#,
        )
        .bind(&collection.name)
        .fetch_optional(&mut *transaction)
        .await?;

        let collection_id: Uuid = if let Some(existing_id) = existing_id {
            sqlx::query_scalar(
                r#"
                UPDATE collections
                SET name = $2,
                    source = 'import',
                    source_name = $3,
                    type = COALESCE($4, type),
                    privacy = COALESCE($5, privacy),
                    updated_at_source = COALESCE($6, updated_at_source),
                    raw_data = $7,
                    updated_at = NOW()
                WHERE id = $1
                RETURNING id
                "#,
            )
            .bind(existing_id)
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
                    id, platform, name, source, source_name, type, privacy, updated_at_source, raw_data
                )
                VALUES ($1, 'instagram', $2, 'import', $3, $4, $5, $6, $7)
                ON CONFLICT (platform, name) DO UPDATE SET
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

        for identity_key in collection.item_keys {
            if let Some(item_id) = item_ids.get(&identity_key) {
                sqlx::query(
                    r#"
                    INSERT INTO saved_item_collections (saved_item_id, collection_id, source)
                    VALUES ($1, $2, 'import')
                    ON CONFLICT (saved_item_id, collection_id) DO UPDATE
                    SET source = 'import'
                    "#,
                )
                .bind(item_id)
                .bind(collection_id)
                .execute(&mut *transaction)
                .await?;
            }
        }
    }

    // Reconcile previously imported collections that were deleted or renamed on Instagram.
    let seen_ids: Vec<Uuid> = seen_collection_ids.into_iter().collect();
    sqlx::query(
        r#"
        DELETE FROM saved_item_collections sic
        USING collections c
        WHERE sic.collection_id = c.id
          AND c.platform = 'instagram'
          AND c.source = 'import'
          AND NOT (c.id = ANY($1))
          AND sic.source = 'import'
        "#,
    )
    .bind(&seen_ids)
    .execute(&mut *transaction)
    .await?;

    let pruned_collections = sqlx::query(
        r#"
        DELETE FROM collections c
        WHERE c.platform = 'instagram'
          AND c.source = 'import'
          AND NOT (c.id = ANY($1))
          AND NOT EXISTS (
              SELECT 1
              FROM saved_item_collections sic
              WHERE sic.collection_id = c.id
                AND sic.source = 'manual'
          )
        "#,
    )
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
        WHERE c.platform = 'instagram'
          AND c.source = 'import'
          AND NOT (c.id = ANY($1))
        "#,
    )
    .bind(&seen_ids)
    .execute(&mut *transaction)
    .await?
    .rows_affected();

    let discrepancy_count = discrepancies.as_array().map_or(0, Vec::len);
    sqlx::query(
        r#"
        UPDATE import_batches
        SET status = 'completed', total_items = $2, total_collections = $3,
            imported_items = $2, imported_collections = $3,
            discrepancies = $4, completed_at = NOW()
        WHERE id = $1
        "#,
    )
    .bind(batch_id)
    .bind(total_items)
    .bind(total_collections)
    .bind(discrepancies)
    .execute(&mut *transaction)
    .await?;

    transaction.commit().await?;
    tracing::info!(
        %batch_id,
        imported_items = total_items,
        imported_collections = total_collections,
        discrepancies = discrepancy_count,
        pruned_collections,
        demoted_collections,
        "Persisted Instagram import batch"
    );
    Ok(())
}
