//! Cryptographic helpers for X OAuth PKCE handshakes and at-rest token encryption.

use aes_gcm::{
    Aes256Gcm, Key, Nonce,
    aead::{Aead, KeyInit},
};
use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use rand::{RngCore, rngs::OsRng};
use sha2::{Digest, Sha256};
use std::fmt;

const CIPHERTEXT_PREFIX: &str = "v1:";
const NONCE_BYTES: usize = 12;
const KEY_DOMAIN_SEPARATOR: &[u8] = b"saves-central:x-token-encryption:v1:";

/// Authenticated AES-256-GCM cipher for encrypting OAuth access and refresh tokens at rest.
#[derive(Clone)]
pub struct TokenCipher {
    key_bytes: [u8; 32],
}

/// Errors returned while encrypting or decrypting persisted OAuth tokens.
#[derive(Debug)]
pub enum CryptoError {
    InvalidFormat,
    CipherFailure,
    InvalidUtf8,
}

impl fmt::Display for CryptoError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidFormat => write!(f, "encrypted token has an unexpected format"),
            Self::CipherFailure => write!(f, "failed to authenticate or process encrypted token"),
            Self::InvalidUtf8 => write!(f, "decrypted token is not valid UTF-8"),
        }
    }
}

impl std::error::Error for CryptoError {}

impl TokenCipher {
    /// Derives a dedicated 256-bit encryption key from the application secret using domain separation.
    pub fn from_secret(secret: &str) -> Self {
        let mut hasher = Sha256::new();
        hasher.update(KEY_DOMAIN_SEPARATOR);
        hasher.update(secret.as_bytes());
        let digest = hasher.finalize();
        let mut key_bytes = [0u8; 32];
        key_bytes.copy_from_slice(&digest);
        Self { key_bytes }
    }

    /// Encrypts `plaintext` with a fresh random 96-bit nonce and returns a versioned string.
    pub fn encrypt(&self, plaintext: &str) -> Result<String, CryptoError> {
        let key = Key::<Aes256Gcm>::from_slice(&self.key_bytes);
        let cipher = Aes256Gcm::new(key);

        let mut nonce_bytes = [0u8; NONCE_BYTES];
        OsRng.fill_bytes(&mut nonce_bytes);
        let nonce = Nonce::from_slice(&nonce_bytes);

        let ciphertext = cipher
            .encrypt(nonce, plaintext.as_bytes())
            .map_err(|_| CryptoError::CipherFailure)?;

        let mut combined = Vec::with_capacity(NONCE_BYTES + ciphertext.len());
        combined.extend_from_slice(&nonce_bytes);
        combined.extend_from_slice(&ciphertext);

        Ok(format!(
            "{CIPHERTEXT_PREFIX}{}",
            URL_SAFE_NO_PAD.encode(combined)
        ))
    }

    /// Decrypts a versioned ciphertext string produced by [`Self::encrypt`].
    pub fn decrypt(&self, encoded: &str) -> Result<String, CryptoError> {
        let payload = encoded
            .strip_prefix(CIPHERTEXT_PREFIX)
            .ok_or(CryptoError::InvalidFormat)?;
        let combined = URL_SAFE_NO_PAD
            .decode(payload)
            .map_err(|_| CryptoError::InvalidFormat)?;
        if combined.len() <= NONCE_BYTES {
            return Err(CryptoError::InvalidFormat);
        }

        let (nonce_bytes, ciphertext) = combined.split_at(NONCE_BYTES);
        let key = Key::<Aes256Gcm>::from_slice(&self.key_bytes);
        let cipher = Aes256Gcm::new(key);
        let nonce = Nonce::from_slice(nonce_bytes);

        let plaintext = cipher
            .decrypt(nonce, ciphertext)
            .map_err(|_| CryptoError::CipherFailure)?;

        String::from_utf8(plaintext).map_err(|_| CryptoError::InvalidUtf8)
    }
}

/// Generates a 256-bit URL-safe CSRF `state` token for an OAuth handshake.
pub fn generate_oauth_state() -> String {
    let mut bytes = [0u8; 32];
    OsRng.fill_bytes(&mut bytes);
    URL_SAFE_NO_PAD.encode(bytes)
}

/// Generates an RFC 7636 PKCE `(code_verifier, code_challenge)` pair using the `S256` method.
pub fn generate_pkce_pair() -> (String, String) {
    let mut verifier_bytes = [0u8; 32];
    OsRng.fill_bytes(&mut verifier_bytes);
    let verifier = URL_SAFE_NO_PAD.encode(verifier_bytes);
    let challenge = compute_pkce_s256_challenge(&verifier);
    (verifier, challenge)
}

/// Computes the base64url-encoded SHA-256 PKCE challenge for a verifier.
pub fn compute_pkce_s256_challenge(verifier: &str) -> String {
    let digest = Sha256::digest(verifier.as_bytes());
    URL_SAFE_NO_PAD.encode(digest)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn token_cipher_round_trips_and_uses_unique_nonces() {
        let cipher = TokenCipher::from_secret("super-secret-key-at-least-32-bytes-long");
        let a = cipher.encrypt("x_access_token_123").expect("encrypt a");
        let b = cipher.encrypt("x_access_token_123").expect("encrypt b");

        assert_ne!(a, b, "each encryption must use a fresh random nonce");
        assert!(a.starts_with("v1:"));
        assert_eq!(cipher.decrypt(&a).expect("decrypt a"), "x_access_token_123");
        assert_eq!(cipher.decrypt(&b).expect("decrypt b"), "x_access_token_123");
    }

    #[test]
    fn token_cipher_rejects_wrong_key_and_tampering() {
        let cipher = TokenCipher::from_secret("secret-one-with-at-least-32-bytes-len");
        let other = TokenCipher::from_secret("secret-two-with-at-least-32-bytes-len");
        let encrypted = cipher.encrypt("refresh_token_secret").expect("encrypt");

        assert!(other.decrypt(&encrypted).is_err());

        let mut tampered = encrypted.clone();
        let last = tampered.pop().unwrap();
        tampered.push(if last == 'A' { 'B' } else { 'A' });
        assert!(cipher.decrypt(&tampered).is_err());
    }

    #[test]
    fn pkce_s256_matches_rfc_7636_vector() {
        // RFC 7636 Appendix B test vector.
        let verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
        let expected = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
        assert_eq!(compute_pkce_s256_challenge(verifier), expected);
    }
}
