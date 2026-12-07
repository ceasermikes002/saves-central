//! Transactional persistence for parsed Instagram exports.

use super::model::InstagramImport;
use serde_json::Value;
use sqlx::PgPool;
use std::collections::HashMap;
use uuid::Uuid;

/// Upserts imported posts and collections, links memberships, and completes the batch.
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

    let imported_item_ids: Vec<Uuid> = item_ids.values().copied().collect();
    sqlx::query("DELETE FROM saved_item_collections WHERE saved_item_id = ANY($1)")
        .bind(&imported_item_ids)
        .execute(&mut *transaction)
        .await?;

    for collection in import.collections {
        let collection_id: Uuid = sqlx::query_scalar(
            r#"
            INSERT INTO collections (
                id, platform, name, source_name, type, privacy, updated_at_source, raw_data
            )
            VALUES ($1, 'instagram', $2, $3, $4, $5, $6, $7)
            ON CONFLICT (platform, name) DO UPDATE SET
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
        .await?;

        for identity_key in collection.item_keys {
            if let Some(item_id) = item_ids.get(&identity_key) {
                sqlx::query(
                    r#"
                    INSERT INTO saved_item_collections (saved_item_id, collection_id)
                    VALUES ($1, $2)
                    ON CONFLICT (saved_item_id, collection_id) DO NOTHING
                    "#,
                )
                .bind(item_id)
                .bind(collection_id)
                .execute(&mut *transaction)
                .await?;
            }
        }
    }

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
    Ok(())
}
