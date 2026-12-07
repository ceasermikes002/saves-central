//! PostgreSQL connection-pool and migration helpers.

use sqlx::{PgPool, postgres::PgPoolOptions};

/// Creates a PostgreSQL connection pool for the supplied database URL.
pub async fn create_pool(database_url: &str) -> Result<PgPool, sqlx::Error> {
    PgPoolOptions::new()
        .max_connections(10)
        .connect(database_url)
        .await
}

/// Applies the backend's embedded SQL migrations to the connected database.
pub async fn migrate(pool: &PgPool) -> Result<(), sqlx::migrate::MigrateError> {
    sqlx::migrate!("./migrations").run(pool).await
}
