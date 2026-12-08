//! Structured `tracing` logging subscriber and Axum HTTP request logging middleware.

use axum::{extract::Request, middleware::Next, response::Response};
use chrono::{SecondsFormat, Utc};
use std::{
    fmt::{self, Write as _},
    io::{self, Write as _},
    sync::atomic::{AtomicU64, Ordering},
    time::Instant,
};
use tracing::{
    Event, Level, Metadata, Subscriber,
    field::{Field, Visit},
    span::{Attributes, Id, Record},
};

/// Default `RUST_LOG` specification applied when the environment variable is unset or empty.
pub const DEFAULT_LOG_FILTER: &str = "backend=info,sqlx=warn";

/// Parsed log-level filter supporting global levels and `target=level` prefix directives.
#[derive(Debug, Clone)]
struct LogFilter {
    default_level: Option<Level>,
    directives: Vec<(String, Option<Level>)>,
}

impl LogFilter {
    /// Parses a comma-separated `RUST_LOG` string (e.g., `"warn,backend=debug,sqlx=error"`).
    fn parse(spec: &str) -> Self {
        let mut default_level = Some(Level::WARN);
        let mut directives = Vec::new();

        for raw_part in spec.split(',') {
            let part = raw_part.trim();
            if part.is_empty() {
                continue;
            }
            if let Some((target, level_str)) = part.split_once('=') {
                let target = target.trim();
                if target.is_empty() {
                    continue;
                }
                if let Some(parsed) = parse_level_opt(level_str.trim()) {
                    directives.push((target.to_owned(), parsed));
                }
            } else if let Some(parsed) = parse_level_opt(part) {
                default_level = parsed;
            }
        }

        // Longest matching module prefix takes precedence.
        directives.sort_by_key(|directive| std::cmp::Reverse(directive.0.len()));

        Self {
            default_level,
            directives,
        }
    }

    /// Returns whether an event with `target` and `level` should be emitted.
    fn allows(&self, target: &str, level: &Level) -> bool {
        let max_level = self
            .directives
            .iter()
            .find(|(prefix, _)| {
                target == prefix
                    || target
                        .strip_prefix(prefix.as_str())
                        .is_some_and(|rest| rest.starts_with("::"))
            })
            .map(|(_, configured)| *configured)
            .unwrap_or(self.default_level);

        max_level.is_some_and(|allowed| *level <= allowed)
    }
}

/// Parses a level keyword (`off`, `error`, `warn`, `info`, `debug`, `trace`).
fn parse_level_opt(raw: &str) -> Option<Option<Level>> {
    match raw.to_ascii_lowercase().as_str() {
        "off" => Some(None),
        "error" => Some(Some(Level::ERROR)),
        "warn" | "warning" => Some(Some(Level::WARN)),
        "info" => Some(Some(Level::INFO)),
        "debug" => Some(Some(Level::DEBUG)),
        "trace" => Some(Some(Level::TRACE)),
        _ => None,
    }
}

/// Captures event message and structured key-value fields into a single formatted line.
#[derive(Default)]
struct FieldVisitor {
    message: Option<String>,
    fields: String,
}

impl FieldVisitor {
    fn push_field(&mut self, name: &str, value: &str) {
        if name == "message" {
            self.message = Some(value.to_owned());
            return;
        }
        if !self.fields.is_empty() {
            self.fields.push(' ');
        }
        let needs_quotes = value.is_empty()
            || value
                .chars()
                .any(|ch| ch.is_whitespace() || ch == '=' || ch == '"');
        if needs_quotes {
            let _ = write!(self.fields, "{name}={value:?}");
        } else {
            let _ = write!(self.fields, "{name}={value}");
        }
    }
}

impl Visit for FieldVisitor {
    fn record_debug(&mut self, field: &Field, value: &dyn fmt::Debug) {
        self.push_field(field.name(), &format!("{value:?}"));
    }

    fn record_str(&mut self, field: &Field, value: &str) {
        self.push_field(field.name(), value);
    }

    fn record_i64(&mut self, field: &Field, value: i64) {
        self.push_field(field.name(), &value.to_string());
    }

    fn record_u64(&mut self, field: &Field, value: u64) {
        self.push_field(field.name(), &value.to_string());
    }

    fn record_bool(&mut self, field: &Field, value: bool) {
        self.push_field(field.name(), if value { "true" } else { "false" });
    }
}

/// Minimal thread-safe `tracing` subscriber emitting structured key-value lines to `stderr`.
struct StructuredLogger {
    filter: LogFilter,
    next_span_id: AtomicU64,
}

impl Subscriber for StructuredLogger {
    fn enabled(&self, metadata: &Metadata<'_>) -> bool {
        self.filter.allows(metadata.target(), metadata.level())
    }

    fn new_span(&self, _span: &Attributes<'_>) -> Id {
        Id::from_u64(self.next_span_id.fetch_add(1, Ordering::Relaxed))
    }

    fn record(&self, _span: &Id, _values: &Record<'_>) {}

    fn record_follows_from(&self, _span: &Id, _follows: &Id) {}

    fn event(&self, event: &Event<'_>) {
        let metadata = event.metadata();
        if !self.enabled(metadata) {
            return;
        }

        let mut visitor = FieldVisitor::default();
        event.record(&mut visitor);

        let timestamp = Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true);
        let level = metadata.level().as_str();
        let target = metadata.target();

        let mut stderr = io::stderr().lock();
        match (visitor.message.as_deref(), visitor.fields.is_empty()) {
            (Some(message), true) => {
                let _ = writeln!(stderr, "{timestamp} {level:>5} {target} {message}");
            }
            (Some(message), false) => {
                let _ = writeln!(
                    stderr,
                    "{timestamp} {level:>5} {target} {message} {}",
                    visitor.fields
                );
            }
            (None, false) => {
                let _ = writeln!(stderr, "{timestamp} {level:>5} {target} {}", visitor.fields);
            }
            (None, true) => {
                let _ = writeln!(stderr, "{timestamp} {level:>5} {target}");
            }
        }
    }

    fn enter(&self, _span: &Id) {}

    fn exit(&self, _span: &Id) {}
}

/// Initializes the global `tracing` subscriber using `RUST_LOG` or [`DEFAULT_LOG_FILTER`].
///
/// Safe to call multiple times; subsequent calls are no-ops.
pub fn init() {
    let spec = std::env::var("RUST_LOG")
        .ok()
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| DEFAULT_LOG_FILTER.to_owned());

    let subscriber = StructuredLogger {
        filter: LogFilter::parse(&spec),
        next_span_id: AtomicU64::new(1),
    };
    let _ = tracing::subscriber::set_global_default(subscriber);
}

/// Axum middleware that logs method, path, response status, and latency for every HTTP request.
///
/// Query strings are intentionally omitted so search terms or future tokens are not written to logs.
pub async fn log_http_request(request: Request, next: Next) -> Response {
    let method = request.method().clone();
    let path = request.uri().path().to_owned();
    let started = Instant::now();

    let response = next.run(request).await;
    let status = response.status();
    let latency_ms = started.elapsed().as_millis() as u64;

    if status.is_server_error() {
        tracing::error!(
            target: "backend::http",
            method = %method,
            path = %path,
            status = status.as_u16(),
            latency_ms,
            "HTTP request failed"
        );
    } else if status.is_client_error() {
        tracing::warn!(
            target: "backend::http",
            method = %method,
            path = %path,
            status = status.as_u16(),
            latency_ms,
            "HTTP request rejected"
        );
    } else {
        tracing::info!(
            target: "backend::http",
            method = %method,
            path = %path,
            status = status.as_u16(),
            latency_ms,
            "HTTP request completed"
        );
    }

    response
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_filter_allows_backend_info_and_mutes_sqlx_info() {
        let filter = LogFilter::parse(DEFAULT_LOG_FILTER);

        assert!(filter.allows("backend", &Level::INFO));
        assert!(filter.allows("backend::http", &Level::INFO));
        assert!(filter.allows("backend::repositories::collections", &Level::WARN));
        assert!(!filter.allows("backend::http", &Level::DEBUG));

        assert!(filter.allows("sqlx::query", &Level::WARN));
        assert!(!filter.allows("sqlx::query", &Level::INFO));
    }

    #[test]
    fn custom_filter_prefers_longest_prefix_and_handles_off() {
        let filter = LogFilter::parse("error,backend=info,backend::http=debug,sqlx=off,bad=nope");

        assert!(filter.allows("backend::http", &Level::DEBUG));
        assert!(!filter.allows("backend::http", &Level::TRACE));
        assert!(filter.allows("backend::importer", &Level::INFO));
        assert!(!filter.allows("backend::importer", &Level::DEBUG));
        assert!(!filter.allows("sqlx::postgres", &Level::ERROR));
        assert!(filter.allows("other_crate", &Level::ERROR));
        assert!(!filter.allows("other_crate", &Level::WARN));
    }

    #[test]
    fn target_prefix_requires_module_boundary() {
        let filter = LogFilter::parse("error,backend=info");

        assert!(filter.allows("backend", &Level::INFO));
        assert!(filter.allows("backend::db", &Level::INFO));
        assert!(!filter.allows("backend_extra", &Level::INFO));
    }
}
