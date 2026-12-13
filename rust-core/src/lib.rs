//! Auralis Rust Core (WebAssembly)
//! - Pure-Rust SHA-256, HMAC-SHA256, PBKDF2-HMAC-SHA256, Base64URL
//! - Self-owned Auralis account password hashing & constant-time verification
//! - Direct Google OAuth 2.0 PKCE S256 challenge generation (RFC 7636)
//! - Session token signing & verification
//! - Fast fuzzy track matching & O(log n) synced lyrics binary search

use std::alloc::{alloc, dealloc, Layout};
use std::slice;

static mut RESULT_BUF: Vec<u8> = Vec::new();
static mut LYRIC_TIMES_BUF: Vec<i32> = Vec::new();

#[no_mangle]
pub extern "C" fn auralis_alloc(len: usize) -> *mut u8 {
    if len == 0 {
        return std::ptr::null_mut();
    }
    let layout = Layout::from_size_align(len, 1).unwrap();
    unsafe { alloc(layout) }
}

#[no_mangle]
pub extern "C" fn auralis_dealloc(ptr: *mut u8, len: usize) {
    if ptr.is_null() || len == 0 {
        return;
    }
    let layout = Layout::from_size_align(len, 1).unwrap();
    unsafe { dealloc(ptr, layout) }
}

#[no_mangle]
pub extern "C" fn auralis_result_ptr() -> *const u8 {
    unsafe { RESULT_BUF.as_ptr() }
}

#[no_mangle]
pub extern "C" fn auralis_result_len() -> usize {
    unsafe { RESULT_BUF.len() }
}

fn set_result(bytes: &[u8]) {
    unsafe {
        RESULT_BUF.clear();
        RESULT_BUF.extend_from_slice(bytes);
    }
}

// ============================================================================
// Pure-Rust SHA-256 (FIPS 180-4) — zero external crate download needed
// ============================================================================

const K: [u32; 64] = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

fn sha256(data: &[u8]) -> [u8; 32] {
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
        0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
    ];

    let bit_len = (data.len() as u64).wrapping_mul(8);
    let mut padded = Vec::with_capacity(data.len() + 72);
    padded.extend_from_slice(data);
    padded.push(0x80);
    while (padded.len() % 64) != 56 {
        padded.push(0);
    }
    padded.extend_from_slice(&bit_len.to_be_bytes());

    let mut w = [0u32; 64];
    for chunk in padded.chunks_exact(64) {
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                chunk[i * 4],
                chunk[i * 4 + 1],
                chunk[i * 4 + 2],
                chunk[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }

        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }

        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
        h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g);
        h[7] = h[7].wrapping_add(hh);
    }

    let mut out = [0u8; 32];
    for i in 0..8 {
        out[i * 4..i * 4 + 4].copy_from_slice(&h[i].to_be_bytes());
    }
    out
}

fn hmac_sha256(key: &[u8], msg: &[u8]) -> [u8; 32] {
    let mut key_block = [0u8; 64];
    if key.len() > 64 {
        let hashed = sha256(key);
        key_block[..32].copy_from_slice(&hashed);
    } else {
        key_block[..key.len()].copy_from_slice(key);
    }

    let mut i_pad = Vec::with_capacity(64 + msg.len());
    for b in key_block {
        i_pad.push(b ^ 0x36);
    }
    i_pad.extend_from_slice(msg);
    let inner = sha256(&i_pad);

    let mut o_pad = [0u8; 96];
    for i in 0..64 {
        o_pad[i] = key_block[i] ^ 0x5c;
    }
    o_pad[64..96].copy_from_slice(&inner);
    sha256(&o_pad)
}

fn pbkdf2_hmac_sha256(password: &[u8], salt: &[u8], iterations: u32) -> [u8; 32] {
    let iters = if iterations == 0 { 10_000 } else { iterations };
    let mut salt_block = Vec::with_capacity(salt.len() + 4);
    salt_block.extend_from_slice(salt);
    salt_block.extend_from_slice(&1u32.to_be_bytes());

    let mut u = hmac_sha256(password, &salt_block);
    let mut out = u;
    for _ in 1..iters {
        u = hmac_sha256(password, &u);
        for i in 0..32 {
            out[i] ^= u[i];
        }
    }
    out
}

fn to_hex(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

fn to_base64url(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = String::with_capacity((bytes.len() * 4 + 2) / 3);
    let mut i = 0;
    while i < bytes.len() {
        let b0 = bytes[i] as u32;
        let b1 = if i + 1 < bytes.len() { bytes[i + 1] as u32 } else { 0 };
        let b2 = if i + 2 < bytes.len() { bytes[i + 2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;

        out.push(TABLE[((triple >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3f) as usize] as char);
        if i + 1 < bytes.len() {
            out.push(TABLE[((triple >> 6) & 0x3f) as usize] as char);
        }
        if i + 2 < bytes.len() {
            out.push(TABLE[(triple & 0x3f) as usize] as char);
        }
        i += 3;
    }
    out
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for i in 0..a.len() {
        diff |= a[i] ^ b[i];
    }
    diff == 0
}

// ============================================================================
// Exported FFI API for TypeScript / Android WebView
// ============================================================================

/// Hash password with PBKDF2-HMAC-SHA256. Writes 64-char hex string to RESULT_BUF.
#[no_mangle]
pub extern "C" fn auralis_hash_password(
    pwd_ptr: *const u8,
    pwd_len: usize,
    salt_ptr: *const u8,
    salt_len: usize,
    iterations: u32,
) -> i32 {
    if pwd_ptr.is_null() || salt_ptr.is_null() {
        return -1;
    }
    let pwd = unsafe { slice::from_raw_parts(pwd_ptr, pwd_len) };
    let salt = unsafe { slice::from_raw_parts(salt_ptr, salt_len) };
    let derived = pbkdf2_hmac_sha256(pwd, salt, iterations);
    let hex = to_hex(&derived);
    set_result(hex.as_bytes());
    0
}

/// Constant-time password verification. Returns 1 if valid, 0 if invalid.
#[no_mangle]
pub extern "C" fn auralis_verify_password(
    pwd_ptr: *const u8,
    pwd_len: usize,
    salt_ptr: *const u8,
    salt_len: usize,
    iterations: u32,
    expected_ptr: *const u8,
    expected_len: usize,
) -> i32 {
    if pwd_ptr.is_null() || salt_ptr.is_null() || expected_ptr.is_null() {
        return 0;
    }
    let pwd = unsafe { slice::from_raw_parts(pwd_ptr, pwd_len) };
    let salt = unsafe { slice::from_raw_parts(salt_ptr, salt_len) };
    let expected = unsafe { slice::from_raw_parts(expected_ptr, expected_len) };
    let derived = pbkdf2_hmac_sha256(pwd, salt, iterations);
    let hex = to_hex(&derived);
    if constant_time_eq(hex.as_bytes(), expected) {
        1
    } else {
        0
    }
}

/// RFC 7636 PKCE S256 code_challenge = BASE64URL(SHA256(code_verifier)).
#[no_mangle]
pub extern "C" fn auralis_pkce_challenge(verifier_ptr: *const u8, verifier_len: usize) -> i32 {
    if verifier_ptr.is_null() || verifier_len == 0 {
        return -1;
    }
    let verifier = unsafe { slice::from_raw_parts(verifier_ptr, verifier_len) };
    let digest = sha256(verifier);
    let challenge = to_base64url(&digest);
    set_result(challenge.as_bytes());
    0
}

/// Sign a self-owned Auralis session payload using HMAC-SHA256 (Base64URL).
#[no_mangle]
pub extern "C" fn auralis_sign_session(
    payload_ptr: *const u8,
    payload_len: usize,
    secret_ptr: *const u8,
    secret_len: usize,
) -> i32 {
    if payload_ptr.is_null() || secret_ptr.is_null() {
        return -1;
    }
    let payload = unsafe { slice::from_raw_parts(payload_ptr, payload_len) };
    let secret = unsafe { slice::from_raw_parts(secret_ptr, secret_len) };
    let sig = hmac_sha256(secret, payload);
    let encoded = to_base64url(&sig);
    set_result(encoded.as_bytes());
    0
}

/// Constant-time verify an Auralis session signature. Returns 1 if valid, 0 otherwise.
#[no_mangle]
pub extern "C" fn auralis_verify_session(
    payload_ptr: *const u8,
    payload_len: usize,
    secret_ptr: *const u8,
    secret_len: usize,
    sig_ptr: *const u8,
    sig_len: usize,
) -> i32 {
    if payload_ptr.is_null() || secret_ptr.is_null() || sig_ptr.is_null() {
        return 0;
    }
    let payload = unsafe { slice::from_raw_parts(payload_ptr, payload_len) };
    let secret = unsafe { slice::from_raw_parts(secret_ptr, secret_len) };
    let provided = unsafe { slice::from_raw_parts(sig_ptr, sig_len) };
    let sig = hmac_sha256(secret, payload);
    let encoded = to_base64url(&sig);
    if constant_time_eq(encoded.as_bytes(), provided) {
        1
    } else {
        0
    }
}

/// Fast fuzzy search score (0 = no match, higher = better match).
#[no_mangle]
pub extern "C" fn auralis_fuzzy_score(
    query_ptr: *const u8,
    query_len: usize,
    target_ptr: *const u8,
    target_len: usize,
) -> i32 {
    if query_ptr.is_null() || target_ptr.is_null() || query_len == 0 || target_len == 0 {
        return 0;
    }
    let q_bytes = unsafe { slice::from_raw_parts(query_ptr, query_len) };
    let t_bytes = unsafe { slice::from_raw_parts(target_ptr, target_len) };

    let q_str = match std::str::from_utf8(q_bytes) {
        Ok(s) => s.to_lowercase(),
        Err(_) => return 0,
    };
    let t_str = match std::str::from_utf8(t_bytes) {
        Ok(s) => s.to_lowercase(),
        Err(_) => return 0,
    };

    if t_str == q_str {
        return 1000;
    }
    if t_str.starts_with(&q_str) {
        return 800;
    }
    if let Some(pos) = t_str.find(&q_str) {
        return 600 - (pos.min(200) as i32);
    }

    // Subsequence match with consecutive & word-boundary bonuses
    let q_chars: Vec<char> = q_str.chars().collect();
    let t_chars: Vec<char> = t_str.chars().collect();
    let mut qi = 0usize;
    let mut score = 0i32;
    let mut streak = 0i32;

    for (ti, &tc) in t_chars.iter().enumerate() {
        if qi < q_chars.len() && tc == q_chars[qi] {
            streak += 1;
            score += 10 + streak * 5;
            if ti == 0 || t_chars[ti - 1] == ' ' || t_chars[ti - 1] == '-' {
                score += 15;
            }
            qi += 1;
        } else {
            streak = 0;
        }
    }

    if qi == q_chars.len() {
        score
    } else {
        0
    }
}

/// O(log n) binary search for active synced lyric line index given sorted ms timestamps (i32 array).
#[no_mangle]
pub extern "C" fn auralis_find_lyric_index(
    times_ptr: *const i32,
    count: usize,
    current_ms: i32,
) -> i32 {
    if times_ptr.is_null() || count == 0 {
        return -1;
    }
    let times = unsafe { slice::from_raw_parts(times_ptr, count) };
    if current_ms < times[0] {
        return -1;
    }
    let mut lo = 0usize;
    let mut hi = count - 1;
    let mut ans = 0usize;
    while lo <= hi {
        let mid = lo + (hi - lo) / 2;
        if times[mid] <= current_ms {
            ans = mid;
            lo = mid + 1;
        } else if mid == 0 {
            break;
        } else {
            hi = mid - 1;
        }
    }
    ans as i32
}

/// Preload sorted lyric timestamps into Rust WASM memory once per track for zero-allocation 60fps lookup.
#[no_mangle]
pub extern "C" fn auralis_set_lyric_timings(times_ptr: *const i32, count: usize) -> i32 {
    unsafe {
        LYRIC_TIMES_BUF.clear();
        if times_ptr.is_null() || count == 0 {
            return 0;
        }
        let slice_data = slice::from_raw_parts(times_ptr, count);
        LYRIC_TIMES_BUF.extend_from_slice(slice_data);
        LYRIC_TIMES_BUF.len() as i32
    }
}

/// Zero-allocation O(log n) lookup against preloaded Rust lyric timings.
#[no_mangle]
pub extern "C" fn auralis_query_lyric_index(current_ms: i32) -> i32 {
    unsafe {
        let count = LYRIC_TIMES_BUF.len();
        if count == 0 || current_ms < LYRIC_TIMES_BUF[0] {
            return -1;
        }
        let mut lo = 0usize;
        let mut hi = count - 1;
        let mut ans = 0usize;
        while lo <= hi {
            let mid = lo + (hi - lo) / 2;
            if LYRIC_TIMES_BUF[mid] <= current_ms {
                ans = mid;
                lo = mid + 1;
            } else if mid == 0 {
                break;
            } else {
                hi = mid - 1;
            }
        }
        ans as i32
    }
}

/// Fast Fisher-Yates shuffle of [0..len) written directly into caller's u32 buffer using Xorshift64*.
#[no_mangle]
pub extern "C" fn auralis_shuffle_indices(out_ptr: *mut u32, len: usize, seed_lo: u32, seed_hi: u32) -> i32 {
    if out_ptr.is_null() || len == 0 {
        return 0;
    }
    let out = unsafe { slice::from_raw_parts_mut(out_ptr, len) };
    for i in 0..len {
        out[i] = i as u32;
    }
    let mut state: u64 = ((seed_hi as u64) << 32) | (seed_lo as u64);
    if state == 0 {
        state = 0x9e3779b97f4a7c15u64;
    }
    let mut i = len - 1;
    while i > 0 {
        state ^= state >> 12;
        state ^= state << 25;
        state ^= state >> 27;
        let rnd = state.wrapping_mul(0x2545F4914F6CDD1Du64);
        let j = (rnd as usize) % (i + 1);
        out.swap(i, j);
        i -= 1;
    }
    len as i32
}
