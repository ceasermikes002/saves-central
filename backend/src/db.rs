//! PostgreSQL connection-pool and migration helpers with Neon pooled/direct support.

use sqlx::{
    PgPool,
    postgres::{PgConnectOptions, PgPoolOptions},
};
use std::{str::FromStr, time::Duration};
use url::Url;

const MAX_POOL_CONNECTIONS: u32 = 10;
const POOL_ACQUIRE_TIMEOUT: Duration = Duration::from_secs(30);
/// Recycle idle connections before Neon's default 5-minute scale-to-zero suspend window.
const POOL_IDLE_TIMEOUT: Duration = Duration::from_secs(240);

/// Creates a PostgreSQL connection pool tuned for both local Postgres and Neon.
///
/// When `database_url` points to a PgBouncer pooled endpoint (e.g. Neon's `-pooler` hostname),
/// the per-connection prepared-statement cache is disabled automatically for transaction-pooling
/// compatibility.
pub async fn create_pool(database_url: &str) -> Result<PgPool, sqlx::Error> {
    let options = build_connect_options(database_url)?;
    PgPoolOptions::new()
        .max_connections(MAX_POOL_CONNECTIONS)
        .acquire_timeout(POOL_ACQUIRE_TIMEOUT)
        .idle_timeout(POOL_IDLE_TIMEOUT)
        // Rely on `idle_timeout` (240s < Neon's 300s suspend window) instead of sending a
        // synchronous `SELECT 1` WAN round-trip before every single pool checkout.
        .test_before_acquire(false)
        .connect_with(options)
        .await
}

/// Applies the backend's embedded SQL migrations using an existing pool (used by tests).
pub async fn migrate(pool: &PgPool) -> Result<(), sqlx::migrate::MigrateError> {
    let mut migrator = sqlx::migrate!("./migrations");
    // Tolerate applied migrations from other branches (e.g. a shared dev DB that ran a
    // feature-branch migration) while still applying pending migrations and verifying checksums.
    migrator.set_ignore_missing(true);
    migrator.run(pool).await
}

/// Applies embedded SQL migrations over a direct (non-pooled) connection when available.
///
/// Uses `database_url_unpooled` when explicitly configured, or automatically derives the direct
/// Neon hostname when `database_url` points at a `-pooler` endpoint so `sqlx::migrate!()`
/// session advisory locks and DDL never run through PgBouncer transaction pooling.
pub async fn migrate_direct(
    database_url: &str,
    database_url_unpooled: Option<&str>,
) -> Result<(), sqlx::Error> {
    let target_url = resolve_migration_url(database_url, database_url_unpooled);
    let options = build_connect_options(&target_url)?;
    let migration_pool = PgPoolOptions::new()
        .max_connections(1)
        .acquire_timeout(POOL_ACQUIRE_TIMEOUT)
        .connect_with(options)
        .await?;

    let result = migrate(&migration_pool).await;
    migration_pool.close().await;
    result.map_err(sqlx::Error::from)
}

/// Parses `database_url` into `PgConnectOptions`, stripping `channel_binding` (unrecognized by
/// `sqlx` 0.8) and disabling prepared-statement caching on `-pooler` hosts.
pub(crate) fn build_connect_options(database_url: &str) -> Result<PgConnectOptions, sqlx::Error> {
    let sanitized = strip_unsupported_query_params(database_url);
    let mut options = PgConnectOptions::from_str(&sanitized)?;
    if is_pooled_host(&sanitized) {
        options = options.statement_cache_capacity(0);
    }
    Ok(options)
}

/// Removes query parameters that `sqlx` 0.8 logs warnings for (such as Neon's `channel_binding`).
fn strip_unsupported_query_params(database_url: &str) -> String {
    let Ok(mut parsed) = Url::parse(database_url) else {
        return database_url.to_owned();
    };
    let retained: Vec<(String, String)> = parsed
        .query_pairs()
        .filter(|(key, _)| !key.eq_ignore_ascii_case("channel_binding"))
        .map(|(key, value)| (key.into_owned(), value.into_owned()))
        .collect();

    if retained.is_empty() {
        parsed.set_query(None);
    } else {
        let mut pairs = parsed.query_pairs_mut();
        pairs.clear();
        for (key, value) in retained {
            pairs.append_pair(&key, &value);
        }
    }
    parsed.into()
}

/// Returns `true` when the URL targets a PgBouncer pooled endpoint (e.g. Neon `-pooler`).
fn is_pooled_host(database_url: &str) -> bool {
    Url::parse(database_url)
        .ok()
        .and_then(|parsed| parsed.host_str().map(str::to_owned))
        .is_some_and(|host| host.contains("-pooler.") || host.ends_with("-pooler"))
}

/// Chooses the direct connection string for migrations: explicit `DATABASE_URL_UNPOOLED` first,
/// otherwise strips `-pooler` from a Neon pooled hostname, falling back to `database_url`.
pub(crate) fn resolve_migration_url(
    database_url: &str,
    database_url_unpooled: Option<&str>,
) -> String {
    if let Some(unpooled) = database_url_unpooled
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        return unpooled.to_owned();
    }

    let Ok(mut parsed) = Url::parse(database_url) else {
        return database_url.to_owned();
    };
    if let Some(host) = parsed.host_str().map(str::to_owned)
        && host.ends_with(".neon.tech")
        && let Some((endpoint, rest)) = host.split_once("-pooler.")
    {
        let direct_host = format!("{endpoint}.{rest}");
        if parsed.set_host(Some(&direct_host)).is_ok() {
            return parsed.into();
        }
    }

    database_url.to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_channel_binding_while_preserving_sslmode() {
        let url = "postgresql://user:pass@ep-test-pooler.c-9.us-east-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require";
        let sanitized = strip_unsupported_query_params(url);
        assert_eq!(
            sanitized,
            "postgresql://user:pass@ep-test-pooler.c-9.us-east-2.aws.neon.tech/neondb?sslmode=require"
        );
    }

    #[test]
    fn derives_direct_neon_url_for_migrations_when_unpooled_env_unset() {
        let pooled = "postgresql://user:pass@ep-wispy-feather-be6klpk2-pooler.c-9.us-east-2.aws.neon.tech/neondb?sslmode=require";
        assert_eq!(
            resolve_migration_url(pooled, None),
            "postgresql://user:pass@ep-wispy-feather-be6klpk2.c-9.us-east-2.aws.neon.tech/neondb?sslmode=require"
        );
    }

    #[test]
    fn prefers_explicit_unpooled_url_and_leaves_local_urls_unchanged() {
        let pooled = "postgresql://user:pass@ep-test-pooler.c-9.us-east-2.aws.neon.tech/neondb?sslmode=require";
        let explicit = "postgresql://user:pass@ep-custom.c-9.us-east-2.aws.neon.tech/neondb?sslmode=require";
        assert_eq!(resolve_migration_url(pooled, Some(explicit)), explicit);

        let local = "postgres://postgres:postgres@localhost:5432/saves";
        assert_eq!(resolve_migration_url(local, None), local);
        assert!(!is_pooled_host(local));
        assert!(is_pooled_host(pooled));
    }
}
