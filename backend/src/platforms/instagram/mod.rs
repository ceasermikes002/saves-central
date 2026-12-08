//! Instagram export parsing, collection rules, and persistence.

/// Validates manual collection names and encodes collection cursors.
pub mod collections;
/// Persists parsed Instagram export data to PostgreSQL.
pub mod importer;
/// Models and parses Instagram's saved-post and collection exports.
pub mod model;
