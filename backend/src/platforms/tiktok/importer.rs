//! Transactional persistence for parsed TikTok JSON data exports.

use super::model::{TikTokCollection, TikTokImport, TikTokSavedItem};
use crate::repositories::platform_accounts::account_collections_lock_key;
use chrono::{DateTime, Utc};
use serde_json::Value;
use sqlx::PgPool;
use std::collections::HashMap;
use uuid::Uuid;

const ITEM_UPSERT_CHUNK_SIZE: usize = 200;

/// Upserts imported TikTok favorite videos and empty favorite collections, completing the import
/// batch while preserving every existing manual collection and manual item assignment.
///
/// Because TikTok's data export does not include video-to-collection assignments, this importer
/// never writes or deletes rows in `saved_item_collections`: newly imported videos land cleanly
/// in the virtual `Other` collection and any moves the user makes are preserved across re-imports.
pub async fn persist(
    pool: &PgPool,
    user_id: i64,
    account_id: Uuid,
    batch_id: Uuid,
    import: TikTokImport,
) -> Result<(), sqlx::Error> {
    let total_items = i32::try_from(import.items.len())
        .map_err(|error| sqlx::Error::Protocol(error.to_string()))?;
    let total_collections = i32::try_from(import.collections.len())
        .map_err(|error| sqlx::Error::Protocol(error.to_string()))?;
    let discrepancies = Value::Array(import.discrepancies);

    let mut transaction = pool.begin().await?;
    let lock_key = account_collections_lock_key("tiktok", user_id, account_id);
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(&lock_key)
        .execute(&mut *transaction)
        .await?;

    let mut remaining_items = import.items.into_iter();
    loop {
        let chunk: Vec<TikTokSavedItem> = remaining_items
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
        let mut titles: Vec<Option<String>> = Vec::with_capacity(len);
        let mut captions: Vec<Option<String>> = Vec::with_capacity(len);
        let mut hashtags_json: Vec<Value> = Vec::with_capacity(len);
        let mut owner_names: Vec<Option<String>> = Vec::with_capacity(len);
        let mut owner_usernames: Vec<Option<String>> = Vec::with_capacity(len);
        let mut owner_urls: Vec<Option<String>> = Vec::with_capacity(len);
        let mut saved_ats: Vec<Option<DateTime<Utc>>> = Vec::with_capacity(len);
        let mut raw_datas: Vec<Value> = Vec::with_capacity(len);

        for item in chunk {
            ids.push(Uuid::new_v4());
            identity_keys.push(item.identity_key);
            external_ids.push(Some(item.external_id));
            urls.push(item.url);
            canonical_urls.push(item.canonical_url);
            titles.push(item.title);
            captions.push(item.caption);
            hashtags_json.push(Value::Array(
                item.hashtags.into_iter().map(Value::String).collect(),
            ));
            owner_names.push(item.owner_name);
            owner_usernames.push(item.owner_username);
            owner_urls.push(item.owner_url);
            saved_ats.push(item.saved_at);
            raw_datas.push(item.raw_data);
        }

        sqlx::query(
            r#"
            INSERT INTO saved_items (
                id, user_id, platform, platform_account_id, identity_key, external_id, url, canonical_url,
                title, caption, hashtags, owner_name, owner_username, owner_url, saved_at, raw_data
            )
            SELECT
                u.id,
                $1,
                'tiktok',
                $2,
                u.identity_key,
                u.external_id,
                u.url,
                u.canonical_url,
                u.title,
                u.caption,
                COALESCE(ARRAY(SELECT jsonb_array_elements_text(u.hashtags_json)), '{}'::text[]),
                u.owner_name,
                u.owner_username,
                u.owner_url,
                u.saved_at,
                u.raw_data
            FROM UNNEST(
                $3::uuid[],
                $4::text[],
                $5::text[],
                $6::text[],
                $7::text[],
                $8::text[],
                $9::text[],
                $10::jsonb[],
                $11::text[],
                $12::text[],
                $13::text[],
                $14::timestamptz[],
                $15::jsonb[]
            ) AS u(
                id, identity_key, external_id, url, canonical_url,
                title, caption, hashtags_json, owner_name, owner_username, owner_url, saved_at, raw_data
            )
            ON CONFLICT (user_id, platform_account_id, identity_key) DO UPDATE SET
                external_id = COALESCE(EXCLUDED.external_id, saved_items.external_id),
                url = CASE
                    WHEN EXCLUDED.owner_username IS NOT NULL THEN EXCLUDED.url
                    WHEN saved_items.owner_username IS NOT NULL THEN saved_items.url
                    ELSE EXCLUDED.url
                END,
                canonical_url = CASE
                    WHEN EXCLUDED.owner_username IS NOT NULL THEN EXCLUDED.canonical_url
                    WHEN saved_items.owner_username IS NOT NULL THEN saved_items.canonical_url
                    ELSE EXCLUDED.canonical_url
                END,
                title = COALESCE(EXCLUDED.title, saved_items.title),
                caption = COALESCE(EXCLUDED.caption, saved_items.caption),
                hashtags = CASE
                    WHEN cardinality(EXCLUDED.hashtags) > 0 THEN EXCLUDED.hashtags
                    ELSE saved_items.hashtags
                END,
                owner_name = COALESCE(EXCLUDED.owner_name, saved_items.owner_name),
                owner_username = COALESCE(EXCLUDED.owner_username, saved_items.owner_username),
                owner_url = COALESCE(EXCLUDED.owner_url, saved_items.owner_url),
                saved_at = COALESCE(EXCLUDED.saved_at, saved_items.saved_at),
                raw_data = CASE
                    WHEN jsonb_array_length(COALESCE(EXCLUDED.raw_data->'media', '[]'::jsonb)) > 0
                        THEN EXCLUDED.raw_data
                    ELSE saved_items.raw_data
                END,
                updated_at = NOW()
            "#,
        )
        .bind(user_id)
        .bind(account_id)
        .bind(&ids)
        .bind(&identity_keys)
        .bind(&external_ids)
        .bind(&urls)
        .bind(&canonical_urls)
        .bind(&titles)
        .bind(&captions)
        .bind(&hashtags_json)
        .bind(&owner_names)
        .bind(&owner_usernames)
        .bind(&owner_urls)
        .bind(&saved_ats)
        .bind(&raw_datas)
        .execute(&mut *transaction)
        .await?;
    }

    // Upsert TikTok Favorite Collection names as empty collections so users can immediately move
    // items from Other into them without recreating folders from scratch.
    let existing_collections: Vec<(Uuid, String, String)> = sqlx::query_as(
        r#"
        SELECT id, name, source
        FROM collections
        WHERE user_id = $1 AND platform_account_id = $2
        ORDER BY (source = 'import') DESC, created_at ASC
        "#,
    )
    .bind(user_id)
    .bind(account_id)
    .fetch_all(&mut *transaction)
    .await?;

    let mut exact_existing: HashMap<String, Uuid> =
        HashMap::with_capacity(existing_collections.len());
    let mut lower_existing: HashMap<String, Uuid> =
        HashMap::with_capacity(existing_collections.len());
    for (id, name, _) in &existing_collections {
        exact_existing.entry(name.clone()).or_insert(*id);
        lower_existing.entry(name.to_lowercase()).or_insert(*id);
    }

    struct ResolvedCollection {
        id: Uuid,
        is_existing: bool,
        collection: TikTokCollection,
    }

    let mut resolved_order: Vec<ResolvedCollection> = Vec::with_capacity(import.collections.len());
    let mut seen_existing: HashMap<Uuid, usize> = HashMap::new();
    let mut seen_new: HashMap<String, usize> = HashMap::new();

    for collection in import.collections {
        let matched_id = exact_existing
            .get(&collection.name)
            .copied()
            .or_else(|| lower_existing.get(&collection.name.to_lowercase()).copied());

        if let Some(existing_id) = matched_id {
            if !seen_existing.contains_key(&existing_id) {
                let idx = resolved_order.len();
                seen_existing.insert(existing_id, idx);
                resolved_order.push(ResolvedCollection {
                    id: existing_id,
                    is_existing: true,
                    collection,
                });
            }
        } else {
            let lower = collection.name.to_lowercase();
            if !seen_new.contains_key(&lower) {
                let idx = resolved_order.len();
                seen_new.insert(lower, idx);
                resolved_order.push(ResolvedCollection {
                    id: Uuid::new_v4(),
                    is_existing: false,
                    collection,
                });
            }
        }
    }

    let mut update_ids = Vec::new();
    let mut update_source_names = Vec::new();
    let mut update_updated_ats: Vec<Option<DateTime<Utc>>> = Vec::new();
    let mut update_raw_datas: Vec<Value> = Vec::new();

    let mut insert_ids = Vec::new();
    let mut insert_names = Vec::new();
    let mut insert_source_names = Vec::new();
    let mut insert_updated_ats: Vec<Option<DateTime<Utc>>> = Vec::new();
    let mut insert_raw_datas: Vec<Value> = Vec::new();

    for entry in resolved_order {
        if entry.is_existing {
            update_ids.push(entry.id);
            update_source_names.push(entry.collection.source_name);
            update_updated_ats.push(entry.collection.updated_at_source);
            update_raw_datas.push(entry.collection.raw_data);
        } else {
            insert_ids.push(entry.id);
            insert_names.push(entry.collection.name);
            insert_source_names.push(entry.collection.source_name);
            insert_updated_ats.push(entry.collection.updated_at_source);
            insert_raw_datas.push(entry.collection.raw_data);
        }
    }

    if !update_ids.is_empty() {
        sqlx::query(
            r#"
            UPDATE collections AS c
            SET source_name = u.source_name,
                updated_at_source = COALESCE(u.updated_at_source, c.updated_at_source),
                raw_data = u.raw_data,
                updated_at = NOW()
            FROM UNNEST(
                $3::uuid[],
                $4::text[],
                $5::timestamptz[],
                $6::jsonb[]
            ) AS u(id, source_name, updated_at_source, raw_data)
            WHERE c.id = u.id AND c.user_id = $1 AND c.platform_account_id = $2
            "#,
        )
        .bind(user_id)
        .bind(account_id)
        .bind(&update_ids)
        .bind(&update_source_names)
        .bind(&update_updated_ats)
        .bind(&update_raw_datas)
        .execute(&mut *transaction)
        .await?;
    }

    if !insert_ids.is_empty() {
        sqlx::query(
            r#"
            INSERT INTO collections (
                id, user_id, platform, platform_account_id, name, source, source_name, updated_at_source, raw_data
            )
            SELECT
                u.id,
                $1,
                'tiktok',
                $2,
                u.name,
                'import',
                u.source_name,
                u.updated_at_source,
                u.raw_data
            FROM UNNEST(
                $3::uuid[],
                $4::text[],
                $5::text[],
                $6::timestamptz[],
                $7::jsonb[]
            ) AS u(id, name, source_name, updated_at_source, raw_data)
            ON CONFLICT (user_id, platform_account_id, name) DO UPDATE SET
                source_name = EXCLUDED.source_name,
                updated_at_source = COALESCE(EXCLUDED.updated_at_source, collections.updated_at_source),
                raw_data = EXCLUDED.raw_data,
                updated_at = NOW()
            "#,
        )
        .bind(user_id)
        .bind(account_id)
        .bind(&insert_ids)
        .bind(&insert_names)
        .bind(&insert_source_names)
        .bind(&insert_updated_ats)
        .bind(&insert_raw_datas)
        .execute(&mut *transaction)
        .await?;
    }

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
        %account_id,
        imported_items = total_items,
        imported_collections = total_collections,
        discrepancies = discrepancy_count,
        "Persisted TikTok import batch"
    );
    Ok(())
}
