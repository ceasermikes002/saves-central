//! Transactional persistence for parsed Instagram exports.

use super::model::{Collection, InstagramImport, SavedItem};
use crate::repositories::platform_accounts::account_collections_lock_key;
use chrono::{DateTime, Utc};
use serde_json::Value;
use sqlx::PgPool;
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

/// Number of `saved_items` rows upserted per PostgreSQL `UNNEST` batch.
/// Keeps per-statement payload size and WAL/TOAST pressure bounded on remote serverless Postgres.
const ITEM_UPSERT_CHUNK_SIZE: usize = 200;

/// Number of `saved_item_collections` memberships inserted per `UNNEST` batch.
const MEMBERSHIP_UPSERT_CHUNK_SIZE: usize = 1_000;

/// Upserts imported posts and collections, links memberships, and completes the batch.
///
/// Uses chunked `UNNEST` batch statements for items, collections, and memberships so imports
/// complete in a constant handful of database round-trips regardless of collection count.
/// Manual collection assignments (`source = 'manual'`) are preserved across re-imports.
pub async fn persist(
    pool: &PgPool,
    user_id: i64,
    account_id: Uuid,
    batch_id: Uuid,
    import: InstagramImport,
) -> Result<(), sqlx::Error> {
    let total_items = i32::try_from(import.items.len())
        .map_err(|error| sqlx::Error::Protocol(error.to_string()))?;
    let total_collections = i32::try_from(import.collections.len())
        .map_err(|error| sqlx::Error::Protocol(error.to_string()))?;
    let discrepancies = Value::Array(import.discrepancies);

    let mut transaction = pool.begin().await?;
    let lock_key = account_collections_lock_key("instagram", user_id, account_id);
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
                id, user_id, platform, platform_account_id, identity_key, external_id, url, canonical_url,
                caption, title, hashtags, owner_name, owner_username, owner_url,
                saved_at, raw_data
            )
            SELECT
                u.id,
                $1,
                'instagram',
                $2,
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
                caption, title, hashtags_json, owner_name, owner_username,
                owner_url, saved_at, raw_data
            )
            ON CONFLICT (user_id, platform_account_id, identity_key) DO UPDATE SET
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
        .bind(account_id)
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

    // Load all existing Instagram collections for this account in one round-trip so exact/case-insensitive
    // matching and stale-collection pruning stay strictly isolated from any sibling account.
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
        collection: Collection,
    }

    // Resolve and deduplicate incoming collections so a single UNNEST statement never
    // targets the same row twice even if an export contains duplicate collection entries.
    let mut resolved_order: Vec<ResolvedCollection> =
        Vec::with_capacity(import.collections.len());
    let mut resolved_by_existing_id: HashMap<Uuid, usize> = HashMap::new();
    let mut resolved_by_new_name: HashMap<String, usize> = HashMap::new();

    for collection in import.collections {
        let matched_id = exact_existing
            .get(&collection.name)
            .copied()
            .or_else(|| lower_existing.get(&collection.name.to_lowercase()).copied());

        if let Some(existing_id) = matched_id {
            if let Some(&idx) = resolved_by_existing_id.get(&existing_id) {
                resolved_order[idx]
                    .collection
                    .item_keys
                    .extend(collection.item_keys);
            } else {
                let idx = resolved_order.len();
                resolved_by_existing_id.insert(existing_id, idx);
                resolved_order.push(ResolvedCollection {
                    id: existing_id,
                    is_existing: true,
                    collection,
                });
            }
        } else if let Some(&idx) = resolved_by_new_name.get(&collection.name) {
            resolved_order[idx]
                .collection
                .item_keys
                .extend(collection.item_keys);
        } else {
            let idx = resolved_order.len();
            resolved_by_new_name.insert(collection.name.clone(), idx);
            resolved_order.push(ResolvedCollection {
                id: Uuid::new_v4(),
                is_existing: false,
                collection,
            });
        }
    }

    let mut update_ids = Vec::new();
    let mut update_names = Vec::new();
    let mut update_source_names = Vec::new();
    let mut update_types: Vec<Option<String>> = Vec::new();
    let mut update_privacies: Vec<Option<String>> = Vec::new();
    let mut update_updated_ats: Vec<Option<DateTime<Utc>>> = Vec::new();
    let mut update_raw_datas: Vec<Value> = Vec::new();

    let mut insert_ids = Vec::new();
    let mut insert_names = Vec::new();
    let mut insert_source_names = Vec::new();
    let mut insert_types: Vec<Option<String>> = Vec::new();
    let mut insert_privacies: Vec<Option<String>> = Vec::new();
    let mut insert_updated_ats: Vec<Option<DateTime<Utc>>> = Vec::new();
    let mut insert_raw_datas: Vec<Value> = Vec::new();

    for entry in &resolved_order {
        if entry.is_existing {
            update_ids.push(entry.id);
            update_names.push(entry.collection.name.clone());
            update_source_names.push(entry.collection.source_name.clone());
            update_types.push(entry.collection.collection_type.clone());
            update_privacies.push(entry.collection.privacy.clone());
            update_updated_ats.push(entry.collection.updated_at_source);
            update_raw_datas.push(entry.collection.raw_data.clone());
        } else {
            insert_ids.push(entry.id);
            insert_names.push(entry.collection.name.clone());
            insert_source_names.push(entry.collection.source_name.clone());
            insert_types.push(entry.collection.collection_type.clone());
            insert_privacies.push(entry.collection.privacy.clone());
            insert_updated_ats.push(entry.collection.updated_at_source);
            insert_raw_datas.push(entry.collection.raw_data.clone());
        }
    }

    if !update_ids.is_empty() {
        sqlx::query(
            r#"
            UPDATE collections AS c
            SET name = u.name,
                source = 'import',
                source_name = u.source_name,
                type = COALESCE(u.collection_type, c.type),
                privacy = COALESCE(u.privacy, c.privacy),
                updated_at_source = COALESCE(u.updated_at_source, c.updated_at_source),
                raw_data = u.raw_data,
                updated_at = NOW()
            FROM UNNEST(
                $3::uuid[],
                $4::text[],
                $5::text[],
                $6::text[],
                $7::text[],
                $8::timestamptz[],
                $9::jsonb[]
            ) AS u(
                id, name, source_name, collection_type, privacy, updated_at_source, raw_data
            )
            WHERE c.id = u.id AND c.user_id = $1 AND c.platform_account_id = $2
            "#,
        )
        .bind(user_id)
        .bind(account_id)
        .bind(&update_ids)
        .bind(&update_names)
        .bind(&update_source_names)
        .bind(&update_types)
        .bind(&update_privacies)
        .bind(&update_updated_ats)
        .bind(&update_raw_datas)
        .execute(&mut *transaction)
        .await?;
    }

    let mut inserted_id_by_name: HashMap<String, Uuid> = HashMap::with_capacity(insert_ids.len());
    if !insert_ids.is_empty() {
        let inserted: Vec<(String, Uuid)> = sqlx::query_as(
            r#"
            INSERT INTO collections (
                id, user_id, platform, platform_account_id, name, source, source_name, type, privacy, updated_at_source, raw_data
            )
            SELECT
                u.id,
                $1,
                'instagram',
                $2,
                u.name,
                'import',
                u.source_name,
                u.collection_type,
                u.privacy,
                u.updated_at_source,
                u.raw_data
            FROM UNNEST(
                $3::uuid[],
                $4::text[],
                $5::text[],
                $6::text[],
                $7::text[],
                $8::timestamptz[],
                $9::jsonb[]
            ) AS u(
                id, name, source_name, collection_type, privacy, updated_at_source, raw_data
            )
            ON CONFLICT (user_id, platform_account_id, name) DO UPDATE SET
                source = 'import',
                source_name = EXCLUDED.source_name,
                type = COALESCE(EXCLUDED.type, collections.type),
                privacy = COALESCE(EXCLUDED.privacy, collections.privacy),
                updated_at_source = COALESCE(EXCLUDED.updated_at_source, collections.updated_at_source),
                raw_data = EXCLUDED.raw_data,
                updated_at = NOW()
            RETURNING name, id
            "#,
        )
        .bind(user_id)
        .bind(account_id)
        .bind(&insert_ids)
        .bind(&insert_names)
        .bind(&insert_source_names)
        .bind(&insert_types)
        .bind(&insert_privacies)
        .bind(&insert_updated_ats)
        .bind(&insert_raw_datas)
        .fetch_all(&mut *transaction)
        .await?;

        for (name, id) in inserted {
            inserted_id_by_name.insert(name, id);
        }
    }

    // Batch-insert all (saved_item_id, collection_id) pairs across every collection at once.
    let mut seen_collection_ids = HashSet::with_capacity(resolved_order.len());
    let mut seen_memberships: HashSet<(Uuid, Uuid)> = HashSet::new();
    let mut membership_item_ids: Vec<Uuid> = Vec::new();
    let mut membership_collection_ids: Vec<Uuid> = Vec::new();

    for entry in resolved_order {
        let collection_id = if entry.is_existing {
            entry.id
        } else {
            inserted_id_by_name
                .get(&entry.collection.name)
                .copied()
                .unwrap_or(entry.id)
        };
        seen_collection_ids.insert(collection_id);

        for identity_key in entry.collection.item_keys {
            if let Some(&item_id) = item_ids.get(&identity_key)
                && seen_memberships.insert((item_id, collection_id))
            {
                membership_item_ids.push(item_id);
                membership_collection_ids.push(collection_id);
            }
        }
    }

    for start in (0..membership_item_ids.len()).step_by(MEMBERSHIP_UPSERT_CHUNK_SIZE) {
        let end = (start + MEMBERSHIP_UPSERT_CHUNK_SIZE).min(membership_item_ids.len());
        sqlx::query(
            r#"
            INSERT INTO saved_item_collections (saved_item_id, collection_id, source)
            SELECT u.item_id, u.collection_id, 'import'
            FROM UNNEST($1::uuid[], $2::uuid[]) AS u(item_id, collection_id)
            ON CONFLICT (saved_item_id, collection_id) DO UPDATE
            SET source = 'import'
            "#,
        )
        .bind(&membership_item_ids[start..end])
        .bind(&membership_collection_ids[start..end])
        .execute(&mut *transaction)
        .await?;
    }

    // Reconcile previously imported collections that were deleted or renamed on Instagram.
    // Skip all three reconciliation queries when no previously imported collections became stale.
    let stale_import_ids: Vec<Uuid> = existing_collections
        .into_iter()
        .filter(|(id, _, source)| source == "import" && !seen_collection_ids.contains(id))
        .map(|(id, _, _)| id)
        .collect();

    let (pruned_collections, demoted_collections) = if stale_import_ids.is_empty() {
        (0, 0)
    } else {
        sqlx::query(
            r#"
            DELETE FROM saved_item_collections
            WHERE collection_id = ANY($1)
              AND source = 'import'
            "#,
        )
        .bind(&stale_import_ids)
        .execute(&mut *transaction)
        .await?;

        let pruned = sqlx::query(
            r#"
            DELETE FROM collections c
            WHERE c.user_id = $1
              AND c.platform_account_id = $2
              AND c.id = ANY($3)
              AND NOT EXISTS (
                  SELECT 1
                  FROM saved_item_collections sic
                  WHERE sic.collection_id = c.id
                    AND sic.source = 'manual'
              )
            "#,
        )
        .bind(user_id)
        .bind(account_id)
        .bind(&stale_import_ids)
        .execute(&mut *transaction)
        .await?
        .rows_affected();

        // If a removed/renamed Instagram collection still holds manually-moved items, demote it
        // to 'manual' so those items stay organized and the collection becomes manageable in-app.
        let demoted = sqlx::query(
            r#"
            UPDATE collections c
            SET source = 'manual',
                updated_at = NOW()
            WHERE c.user_id = $1
              AND c.platform_account_id = $2
              AND c.id = ANY($3)
            "#,
        )
        .bind(user_id)
        .bind(account_id)
        .bind(&stale_import_ids)
        .execute(&mut *transaction)
        .await?
        .rows_affected();

        (pruned, demoted)
    };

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
        pruned_collections,
        demoted_collections,
        "Persisted Instagram import batch"
    );
    Ok(())
}
