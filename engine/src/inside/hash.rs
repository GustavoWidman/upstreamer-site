//! Child of `auth::password`: upstreamer's `impl Hash` without the check of a password, and so
//! without the code that hashes one.

use super::*;

impl Hash {
    /// The error completes a sentence that names the user.
    pub fn parse(text: &str) -> Result<Hash, &'static str> {
        let parts = if let Some(rest) = text.strip_prefix("$argon2id$") {
            argon2id(rest)?
        } else if ["$2a$", "$2b$", "$2y$"].iter().any(|v| text.starts_with(v)) {
            bcrypt(&text[4..])?
        } else {
            return Err(NOT_A_HASH);
        };
        Ok(Hash {
            text: text.into(),
            parts,
        })
    }
}
