//! Data-access modules for persisted collections, platform accounts, and saved items.

/// PostgreSQL queries and transactional mutations for platform-scoped collections.
pub mod collections;

/// PostgreSQL queries and mutations for per-platform social accounts (`main` and `alt`).
pub mod platform_accounts;

/// PostgreSQL queries for cross-platform library browsing and full-library search.
pub mod saved_items;
