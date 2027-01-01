//! Live PostgreSQL integration tests (run via `cargo test -- --ignored`).
//!
//! Each test creates an isolated temporary schema, runs migrations against it,
//! exercises real Axum routes and handlers, and drops the schema on completion.

mod account;
mod auth_email;
mod billing;
mod collections;
mod mobile_auth;
mod multi_account;

use crate::{auth::PgAuthState, db};
use rs_auth::{
    axum::extract::CurrentUser,
    types::{NewUser, PublicUser},
};
use sqlx::{Executor, PgPool, postgres::PgPoolOptions};
use std::net::SocketAddr;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

pub(super) const TEST_AUTH_SECRET: &str =
    "test-secret-key-at-least-32-bytes-long-for-rs-auth-tests";

pub(super) async fn create_isolated_schema_pool(database_url: &str, schema: &str) -> PgPool {
    let direct_url = db::resolve_migration_url(
        database_url,
        std::env::var("DATABASE_URL_UNPOOLED").ok().as_deref(),
    );
    let admin_pool = db::create_pool(&direct_url)
        .await
        .expect("connect to postgres");
    sqlx::query(&format!("CREATE SCHEMA \"{schema}\""))
        .execute(&admin_pool)
        .await
        .expect("create temporary verification schema");
    admin_pool.close().await;

    let search_path_sql = format!("SET search_path TO \"{schema}\"");
    let options = db::build_connect_options(&direct_url).expect("parse direct database URL");
    PgPoolOptions::new()
        .max_connections(5)
        .after_connect(move |conn, _meta| {
            let sql = search_path_sql.clone();
            Box::pin(async move {
                conn.execute(sql.as_str()).await?;
                Ok(())
            })
        })
        .connect_with(options)
        .await
        .expect("connect to isolated schema pool")
}

pub(super) async fn drop_isolated_schema(database_url: &str, schema: &str) {
    if let Ok(admin_pool) = db::create_pool(database_url).await {
        let _ = sqlx::query(&format!("DROP SCHEMA IF EXISTS \"{schema}\" CASCADE"))
            .execute(&admin_pool)
            .await;
        admin_pool.close().await;
    }
}

pub(super) async fn signup_test_user(
    auth_state: &PgAuthState,
    email: &str,
    name: &str,
) -> CurrentUser {
    let signup = auth_state
        .service
        .signup(
            NewUser {
                email: email.to_owned(),
                name: Some(name.to_owned()),
                password: "password123".to_owned(),
            },
            None,
            None,
        )
        .await
        .expect("signup test user");
    CurrentUser {
        user: PublicUser::from(signup.user),
        session: signup.session.expect("auto sign-in session expected"),
    }
}

pub(super) async fn send_http_request(
    addr: SocketAddr,
    method: &str,
    path: &str,
    cookie: Option<&str>,
    json_body: Option<&str>,
) -> (u16, Vec<(String, String)>, String) {
    let mut extra = Vec::new();
    if let Some(cookie) = cookie {
        extra.push(("Cookie", cookie));
    }
    send_http_request_with_headers(addr, method, path, &extra, json_body).await
}

pub(super) async fn send_http_request_with_headers(
    addr: SocketAddr,
    method: &str,
    path: &str,
    extra_headers: &[(&str, &str)],
    json_body: Option<&str>,
) -> (u16, Vec<(String, String)>, String) {
    let mut stream = tokio::net::TcpStream::connect(addr)
        .await
        .expect("connect to test server");
    let body = json_body.unwrap_or("");
    let mut request = format!(
        "{method} {path} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n"
    );
    for (name, value) in extra_headers {
        request.push_str(&format!("{name}: {value}\r\n"));
    }
    if json_body.is_some() {
        request.push_str("Content-Type: application/json\r\n");
        request.push_str(&format!("Content-Length: {}\r\n", body.len()));
    }
    request.push_str("\r\n");
    request.push_str(body);

    stream
        .write_all(request.as_bytes())
        .await
        .expect("write http request");

    let mut raw = Vec::new();
    stream
        .read_to_end(&mut raw)
        .await
        .expect("read http response");
    let response = String::from_utf8(raw).expect("utf8 http response");
    let (head, body_part) = response
        .split_once("\r\n\r\n")
        .expect("http header/body separator");
    let mut lines = head.lines();
    let status_line = lines.next().expect("status line");
    let status: u16 = status_line
        .split_whitespace()
        .nth(1)
        .expect("status code")
        .parse()
        .expect("numeric status code");
    let headers = lines
        .filter_map(|line| {
            line.split_once(':')
                .map(|(k, v)| (k.trim().to_ascii_lowercase(), v.trim().to_owned()))
        })
        .collect();
    (status, headers, body_part.to_owned())
}
