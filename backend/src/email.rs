//! Transactional authentication email delivery via Resend with a local log fallback.

use crate::config::ResendConfig;
use rs_auth::{email::EmailSender, error::AuthError, types::User};
use serde::{Deserialize, Serialize};
use std::{
    future::Future,
    pin::Pin,
    time::{Duration, Instant},
};
use url::Url;

const RESEND_HTTP_TIMEOUT: Duration = Duration::from_secs(10);
const MAX_ERROR_BODY_LEN: usize = 240;

/// Application email sender supporting Resend HTTP delivery and local structured-log fallback.
#[derive(Clone)]
pub enum AppEmailSender {
    Resend(ResendEmailSender),
    Log { frontend_url: String },
}

impl AppEmailSender {
    /// Builds a Resend-backed sender when configured, or falls back to structured dev logging.
    pub fn from_config(resend: Option<&ResendConfig>, frontend_url: String) -> Result<Self, String> {
        match resend {
            Some(config) => Ok(Self::Resend(ResendEmailSender::new(
                config.clone(),
                frontend_url,
            )?)),
            None => Ok(Self::Log { frontend_url }),
        }
    }

    /// Returns a stable provider label for startup telemetry.
    pub fn provider_name(&self) -> &'static str {
        match self {
            Self::Resend(_) => "resend",
            Self::Log { .. } => "log",
        }
    }
}

/// Resend HTTP API client implementing `rs-auth`'s [`EmailSender`] trait.
#[derive(Clone)]
pub struct ResendEmailSender {
    http: reqwest::Client,
    config: ResendConfig,
    frontend_url: String,
}

impl ResendEmailSender {
    /// Creates a new Resend sender with a bounded HTTP timeout.
    pub fn new(config: ResendConfig, frontend_url: String) -> Result<Self, String> {
        let http = reqwest::Client::builder()
            .timeout(RESEND_HTTP_TIMEOUT)
            .build()
            .map_err(|error| format!("failed to build Resend HTTP client: {error}"))?;

        Ok(Self {
            http,
            config,
            frontend_url: frontend_url.trim_end_matches('/').to_owned(),
        })
    }

    #[cfg(test)]
    /// Creates a sender pointed at a local mock server without consulting OS proxy settings.
    pub fn new_for_test(config: ResendConfig, frontend_url: String) -> Self {
        let http = reqwest::Client::builder()
            .no_proxy()
            .timeout(RESEND_HTTP_TIMEOUT)
            .build()
            .expect("build test Resend HTTP client");

        Self {
            http,
            config,
            frontend_url: frontend_url.trim_end_matches('/').to_owned(),
        }
    }

    async fn send(
        &self,
        email_type: &'static str,
        user: &User,
        subject: &str,
        html: String,
        text: String,
    ) -> Result<(), AuthError> {
        let endpoint = format!("{}/emails", self.config.api_base_url.trim_end_matches('/'));
        let payload = ResendEmailPayload {
            from: &self.config.from,
            to: [user.email.as_str()],
            subject,
            html,
            text,
        };

        let started = Instant::now();
        let response = self
            .http
            .post(&endpoint)
            .bearer_auth(&self.config.api_key)
            .json(&payload)
            .send()
            .await
            .map_err(|error| {
                let latency_ms = started.elapsed().as_millis() as u64;
                tracing::error!(
                    target: "backend::email",
                    provider = "resend",
                    email_type,
                    user_id = user.id,
                    latency_ms,
                    error = %error,
                    "Auth email request failed"
                );
                AuthError::Internal("failed to reach email provider".to_owned())
            })?;

        let status = response.status();
        let latency_ms = started.elapsed().as_millis() as u64;

        if status.is_success() {
            let resend_id = response
                .json::<ResendSuccessResponse>()
                .await
                .map(|body| body.id)
                .unwrap_or_default();
            tracing::info!(
                target: "backend::email",
                provider = "resend",
                email_type,
                user_id = user.id,
                resend_id = %resend_id,
                latency_ms,
                "Auth email sent"
            );
            return Ok(());
        }

        let error_detail = response
            .text()
            .await
            .unwrap_or_default()
            .chars()
            .take(MAX_ERROR_BODY_LEN)
            .collect::<String>();

        tracing::error!(
            target: "backend::email",
            provider = "resend",
            email_type,
            user_id = user.id,
            status = status.as_u16(),
            latency_ms,
            detail = %error_detail,
            "Auth email rejected by provider"
        );
        Err(AuthError::Internal(format!(
            "email provider returned HTTP {}",
            status.as_u16()
        )))
    }
}

impl EmailSender for AppEmailSender {
    fn send_verification_email<'life0, 'life1, 'life2, 'async_trait>(
        &'life0 self,
        user: &'life1 User,
        token: &'life2 str,
    ) -> Pin<Box<dyn Future<Output = Result<(), AuthError>> + Send + 'async_trait>>
    where
        'life0: 'async_trait,
        'life1: 'async_trait,
        'life2: 'async_trait,
        Self: 'async_trait,
    {
        Box::pin(async move {
            let verify_url = build_action_url(self.frontend_url(), "/verify-email", token)?;
            match self {
                Self::Resend(sender) => {
                    let (subject, html, text) = render_verification_email(user, &verify_url);
                    sender
                        .send("verification", user, subject, html, text)
                        .await
                }
                Self::Log { .. } => {
                    tracing::info!(
                        target: "backend::email",
                        provider = "log",
                        email_type = "verification",
                        user_id = user.id,
                        verify_url = %verify_url,
                        "Verification email (dev log mode)"
                    );
                    Ok(())
                }
            }
        })
    }

    fn send_password_reset_email<'life0, 'life1, 'life2, 'async_trait>(
        &'life0 self,
        user: &'life1 User,
        token: &'life2 str,
    ) -> Pin<Box<dyn Future<Output = Result<(), AuthError>> + Send + 'async_trait>>
    where
        'life0: 'async_trait,
        'life1: 'async_trait,
        'life2: 'async_trait,
        Self: 'async_trait,
    {
        Box::pin(async move {
            let reset_url = build_action_url(self.frontend_url(), "/reset-password", token)?;
            match self {
                Self::Resend(sender) => {
                    let (subject, html, text) = render_password_reset_email(user, &reset_url);
                    sender
                        .send("password_reset", user, subject, html, text)
                        .await
                }
                Self::Log { .. } => {
                    tracing::info!(
                        target: "backend::email",
                        provider = "log",
                        email_type = "password_reset",
                        user_id = user.id,
                        reset_url = %reset_url,
                        "Password reset email (dev log mode)"
                    );
                    Ok(())
                }
            }
        })
    }
}

impl AppEmailSender {
    fn frontend_url(&self) -> &str {
        match self {
            Self::Resend(sender) => &sender.frontend_url,
            Self::Log { frontend_url } => frontend_url,
        }
    }
}

#[derive(Serialize)]
struct ResendEmailPayload<'a> {
    from: &'a str,
    to: [&'a str; 1],
    subject: &'a str,
    html: String,
    text: String,
}

#[derive(Deserialize)]
struct ResendSuccessResponse {
    id: String,
}

/// Constructs a frontend action link (e.g. `/verify-email?token=...`) with safe query encoding.
fn build_action_url(frontend_url: &str, path: &str, token: &str) -> Result<String, AuthError> {
    let base = format!("{}{}", frontend_url.trim_end_matches('/'), path);
    let mut url = Url::parse(&base)
        .map_err(|error| AuthError::Internal(format!("invalid FRONTEND_URL: {error}")))?;
    url.query_pairs_mut().append_pair("token", token);
    Ok(url.into())
}

fn render_verification_email(user: &User, verify_url: &str) -> (&'static str, String, String) {
    let greeting = greeting_line(user.name.as_deref());
    let subject = "Verify your email for Saves Central";
    let html = render_email_html(
        &greeting,
        "Confirm your email address to finish setting up your Saves Central account and access your private library.",
        "Verify email",
        verify_url,
        "This link expires in 1 hour. If you did not create a Saves Central account, you can safely ignore this email.",
    );
    let text = format!(
        "{greeting}\n\n\
Confirm your email address to finish setting up your Saves Central account:\n\
{verify_url}\n\n\
This link expires in 1 hour. If you did not create a Saves Central account, you can ignore this email.\n"
    );
    (subject, html, text)
}

fn render_password_reset_email(user: &User, reset_url: &str) -> (&'static str, String, String) {
    let greeting = greeting_line(user.name.as_deref());
    let subject = "Reset your Saves Central password";
    let html = render_email_html(
        &greeting,
        "Use the link below to choose a new password for your Saves Central account.",
        "Reset password",
        reset_url,
        "This link expires in 1 hour. If you did not request a password reset, you can safely ignore this email.",
    );
    let text = format!(
        "{greeting}\n\n\
Use the link below to reset your Saves Central password:\n\
{reset_url}\n\n\
This link expires in 1 hour. If you did not request a password reset, you can ignore this email.\n"
    );
    (subject, html, text)
}

fn greeting_line(name: Option<&str>) -> String {
    match name.map(str::trim).filter(|value| !value.is_empty()) {
        Some(trimmed) => format!("Hi {trimmed},"),
        None => "Hi there,".to_owned(),
    }
}

fn render_email_html(
    greeting: &str,
    body: &str,
    cta_label: &str,
    cta_url: &str,
    footer: &str,
) -> String {
    let safe_greeting = escape_html(greeting);
    let safe_body = escape_html(body);
    let safe_cta_label = escape_html(cta_label);
    let safe_cta_url = escape_html(cta_url);
    let safe_footer = escape_html(footer);

    format!(
        r#"<!doctype html>
<html lang="en">
<body style="margin:0;padding:32px 16px;background-color:#faf9f6;color:#111111;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e6e4de;border-radius:12px;">
    <tr>
      <td style="padding:32px;">
        <p style="margin:0 0 20px;font-size:15px;font-weight:600;letter-spacing:-0.01em;color:#111111;">Saves Central</p>
        <p style="margin:0 0 12px;font-size:15px;line-height:1.5;color:#111111;">{safe_greeting}</p>
        <p style="margin:0 0 24px;font-size:15px;line-height:1.6;color:#44423d;">{safe_body}</p>
        <p style="margin:0 0 24px;">
          <a href="{safe_cta_url}" style="display:inline-block;padding:12px 20px;background-color:#111111;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;border-radius:8px;">{safe_cta_label}</a>
        </p>
        <p style="margin:0 0 16px;font-size:13px;line-height:1.5;color:#6b6860;word-break:break-all;">Or copy and paste this link into your browser:<br><a href="{safe_cta_url}" style="color:#111111;">{safe_cta_url}</a></p>
        <p style="margin:0;padding-top:16px;border-top:1px solid #eceae4;font-size:12px;line-height:1.5;color:#6b6860;">{safe_footer}</p>
      </td>
    </tr>
  </table>
</body>
</html>"#
    )
}

fn escape_html(input: &str) -> String {
    let mut escaped = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '&' => escaped.push_str("&amp;"),
            '<' => escaped.push_str("&lt;"),
            '>' => escaped.push_str("&gt;"),
            '"' => escaped.push_str("&quot;"),
            '\'' => escaped.push_str("&#39;"),
            _ => escaped.push(ch),
        }
    }
    escaped
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        Json, Router,
        extract::State,
        http::{HeaderMap, StatusCode},
        routing::post,
    };
    use serde_json::{Value, json};
    use std::sync::{Arc, Mutex};
    use time::OffsetDateTime;

    fn sample_user(name: Option<&str>) -> User {
        let now = OffsetDateTime::now_utc();
        User {
            id: 42,
            email: "alice@example.com".to_owned(),
            name: name.map(str::to_owned),
            password_hash: None,
            email_verified_at: None,
            image: None,
            created_at: now,
            updated_at: now,
        }
    }

    #[test]
    fn builds_encoded_verification_url() {
        let url = build_action_url("http://localhost:3000/", "/verify-email", "abc+123=xyz")
            .expect("valid URL");
        assert_eq!(url, "http://localhost:3000/verify-email?token=abc%2B123%3Dxyz");
    }

    #[test]
    fn escapes_untrusted_name_in_email_html() {
        let user = sample_user(Some("<script>alert('xss')</script>"));
        let (_, html, _) =
            render_verification_email(&user, "http://localhost:3000/verify-email?token=tok");
        assert!(!html.contains("<script>"));
        assert!(html.contains("&lt;script&gt;alert(&#39;xss&#39;)&lt;/script&gt;"));
    }

    #[tokio::test]
    async fn resend_sender_posts_expected_payload_and_handles_errors() {
        type CapturedRequests = Arc<Mutex<Vec<(Option<String>, Value)>>>;

        let captured: CapturedRequests = Arc::new(Mutex::new(Vec::new()));
        let captured_clone = captured.clone();

        let mock_app = Router::new()
            .route(
                "/emails",
                post(
                    |State(store): State<CapturedRequests>,
                     headers: HeaderMap,
                     Json(body): Json<Value>| async move {
                        let auth = headers
                            .get("authorization")
                            .and_then(|value| value.to_str().ok())
                            .map(str::to_owned);
                        let is_fail = body
                            .get("to")
                            .and_then(|to| to.get(0))
                            .and_then(Value::as_str)
                            == Some("fail@example.com");
                        store.lock().unwrap().push((auth, body));
                        if is_fail {
                            (
                                StatusCode::FORBIDDEN,
                                Json(json!({ "message": "domain not verified" })),
                            )
                        } else {
                            (StatusCode::OK, Json(json!({ "id": "re_test_123" })))
                        }
                    },
                ),
            )
            .with_state(captured_clone);

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind mock Resend listener");
        let addr = listener.local_addr().expect("mock addr");
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, mock_app).await;
        });

        let sender = AppEmailSender::Resend(ResendEmailSender::new_for_test(
            ResendConfig {
                api_key: "re_secret_key".to_owned(),
                from: "Saves Central <onboarding@resend.dev>".to_owned(),
                api_base_url: format!("http://{addr}"),
            },
            "http://localhost:3000".to_owned(),
        ));

        let user = sample_user(Some("Alice"));
        sender
            .send_verification_email(&user, "verify_token_123")
            .await
            .expect("verification email succeeds");

        sender
            .send_password_reset_email(&user, "reset_token_789")
            .await
            .expect("password reset email succeeds");

        let mut failing_user = sample_user(None);
        failing_user.email = "fail@example.com".to_owned();
        let err = sender
            .send_verification_email(&failing_user, "verify_token_456")
            .await
            .expect_err("403 must surface as AuthError");
        assert!(matches!(err, AuthError::Internal(_)));

        let requests = captured.lock().unwrap();
        assert_eq!(requests.len(), 3);
        assert_eq!(requests[0].0.as_deref(), Some("Bearer re_secret_key"));
        assert_eq!(
            requests[0].1["from"],
            "Saves Central <onboarding@resend.dev>"
        );
        assert_eq!(requests[0].1["to"], json!(["alice@example.com"]));
        assert!(
            requests[0].1["html"]
                .as_str()
                .unwrap()
                .contains("http://localhost:3000/verify-email?token=verify_token_123")
        );
        assert!(
            requests[1].1["html"]
                .as_str()
                .unwrap()
                .contains("http://localhost:3000/reset-password?token=reset_token_789")
        );

        server.abort();
    }
}
