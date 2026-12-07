//! Instagram export parsing and persistence.

/// Persists parsed Instagram export data to PostgreSQL.
pub mod importer;
/// Models and parses Instagram's saved-post and collection exports.
pub mod model;
