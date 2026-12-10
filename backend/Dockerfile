# Pin both builder and runtime stages to Debian Bookworm so glibc versions always match.
FROM lukemathwalker/cargo-chef:latest-rust-1-bookworm AS chef
WORKDIR /app

FROM chef AS planner
COPY . .
RUN cargo chef prepare --recipe-path recipe.json

FROM chef AS builder
COPY --from=planner /app/recipe.json recipe.json
# Cache compiled dependencies separately from application source changes.
RUN cargo chef cook --release --locked --recipe-path recipe.json
COPY . .
ENV CARGO_PROFILE_RELEASE_STRIP=symbols
RUN cargo build --release --locked --bin backend

FROM debian:bookworm-slim AS runtime
WORKDIR /app

# Install root CA certificates for TLS PostgreSQL connections and outbound HTTPS (Resend, X API).
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --no-create-home --shell /usr/sbin/nologin appuser

COPY --from=builder --chown=appuser:appuser /app/target/release/backend /usr/local/bin/backend

USER appuser
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/backend"]
