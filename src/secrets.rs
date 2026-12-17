use crate::{Status, db::Result};
use ring::aead::{AES_256_GCM, Aad, LessSafeKey, Nonce, UnboundKey};
const FAIL: Status = Status::INTERNAL_SERVER_ERROR;

fn cipher(master: &[u8; 32]) -> LessSafeKey {
    LessSafeKey::new(UnboundKey::new(&AES_256_GCM, master).unwrap())
}
pub fn seal(master: &[u8; 32], id: &str, key: &str) -> Result<Vec<u8>> {
    seal_bytes(master, id, key.as_bytes())
}

pub fn seal_bytes(master: &[u8; 32], id: &str, value: &[u8]) -> Result<Vec<u8>> {
    let iv = rand::random::<[u8; 12]>();
    let mut data = Vec::with_capacity(value.len() + 28);
    data.extend_from_slice(&iv);
    data.extend_from_slice(value);
    let tag = cipher(master)
        .seal_in_place_separate_tag(
            Nonce::assume_unique_for_key(iv),
            Aad::from(id.as_bytes()),
            &mut data[12..],
        )
        .map_err(|_| FAIL)?;
    data.extend_from_slice(tag.as_ref());
    Ok(data)
}
pub fn unseal(master: &[u8; 32], id: &str, bytes: Vec<u8>) -> Result<String> {
    String::from_utf8(unseal_bytes(master, id, bytes)?).map_err(|_| FAIL)
}
pub fn unseal_bytes(master: &[u8; 32], id: &str, mut bytes: Vec<u8>) -> Result<Vec<u8>> {
    let (iv, data) = bytes.split_at_mut_checked(12).ok_or(FAIL)?;
    let key = cipher(master)
        .open_in_place(
            Nonce::try_assume_unique_for_key(iv).map_err(|_| FAIL)?,
            Aad::from(id.as_bytes()),
            data,
        )
        .map_err(|_| FAIL)?;
    let size = key.len();
    bytes.copy_within(12..12 + size, 0);
    bytes.truncate(size);
    Ok(bytes)
}
