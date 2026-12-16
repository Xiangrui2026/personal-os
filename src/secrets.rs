use crate::{Status, db::Result};
use ring::aead::{AES_256_GCM, Aad, LessSafeKey, Nonce, UnboundKey};
const FAIL: Status = Status::INTERNAL_SERVER_ERROR;

fn cipher(master: &[u8; 32]) -> LessSafeKey {
    LessSafeKey::new(UnboundKey::new(&AES_256_GCM, master).unwrap())
}
pub fn seal(master: &[u8; 32], id: &str, key: &str) -> Result<Vec<u8>> {
    let iv = rand::random::<[u8; 12]>();
    let mut data = key.as_bytes().to_owned();
    cipher(master)
        .seal_in_place_append_tag(
            Nonce::assume_unique_for_key(iv),
            Aad::from(id.as_bytes()),
            &mut data,
        )
        .map_err(|_| FAIL)?;
    Ok([iv.as_slice(), data.as_slice()].concat())
}
pub fn unseal(master: &[u8; 32], id: &str, mut bytes: Vec<u8>) -> Result<String> {
    let (iv, data) = bytes.split_at_mut_checked(12).ok_or(FAIL)?;
    let key = cipher(master)
        .open_in_place(
            Nonce::try_assume_unique_for_key(iv).map_err(|_| FAIL)?,
            Aad::from(id.as_bytes()),
            data,
        )
        .map_err(|_| FAIL)?;
    String::from_utf8(key.to_vec()).map_err(|_| FAIL)
}
