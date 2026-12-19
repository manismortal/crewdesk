//! Pairing codes + bearer tokens. Only the SHA-256 hash of the token
//! is ever stored; comparison is constant-time.

use rand::RngCore;
use sha2::{Digest, Sha256};
use std::time::{Duration, Instant};

pub fn sha256_hex(data: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(data);
    format!("{:x}", hasher.finalize())
}

pub fn generate_token() -> String {
    let mut bytes = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut bytes);
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn generate_pairing_code() -> String {
    let mut bytes = [0u8; 4];
    rand::thread_rng().fill_bytes(&mut bytes);
    let n = u32::from_le_bytes(bytes) % 1_000_000;
    format!("{n:06}")
}

pub struct PairingCode {
    code: String,
    expires: Instant,
}

impl PairingCode {
    pub fn new() -> (Self, String) {
        let code = generate_pairing_code();
        (
            Self { code: code.clone(), expires: Instant::now() + Duration::from_secs(600) },
            code,
        )
    }

    pub fn verify(&self, attempt: &str) -> bool {
        Instant::now() < self.expires && constant_time_eq(&self.code, attempt)
    }
}

pub fn constant_time_eq(a: &str, b: &str) -> bool {
    if a.len() != b.len() {
        return false;
    }
    a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

pub fn token_matches(token: &str, stored_hash: &str) -> bool {
    constant_time_eq(&sha256_hex(token.as_bytes()), stored_hash)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn token_hash_roundtrip() {
        let token = generate_token();
        assert_eq!(token.len(), 64);
        let hash = sha256_hex(token.as_bytes());
        assert!(token_matches(&token, &hash));
        assert!(!token_matches("wrong", &hash));
    }

    #[test]
    fn pairing_code_is_six_digits_and_verifies() {
        let (pairing, code) = PairingCode::new();
        assert_eq!(code.len(), 6);
        assert!(code.chars().all(|c| c.is_ascii_digit()));
        assert!(pairing.verify(&code));
        assert!(!pairing.verify("000000-wrong"));
    }
}
