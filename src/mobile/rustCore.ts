import { AURALIS_CORE_WASM_BASE64 } from "./rustCoreWasm";

interface AuralisRustExports {
  auralis_alloc: (len: number) => number;
  auralis_dealloc: (ptr: number, len: number) => void;
  auralis_result_ptr: () => number;
  auralis_result_len: () => number;
  auralis_hash_password: (
    pwdPtr: number,
    pwdLen: number,
    saltPtr: number,
    saltLen: number,
    iterations: number,
  ) => number;
  auralis_verify_password: (
    pwdPtr: number,
    pwdLen: number,
    saltPtr: number,
    saltLen: number,
    iterations: number,
    expectedPtr: number,
    expectedLen: number,
  ) => number;
  auralis_pkce_challenge: (verifierPtr: number, verifierLen: number) => number;
  auralis_sign_session: (
    payloadPtr: number,
    payloadLen: number,
    secretPtr: number,
    secretLen: number,
  ) => number;
  auralis_verify_session: (
    payloadPtr: number,
    payloadLen: number,
    secretPtr: number,
    secretLen: number,
    sigPtr: number,
    sigLen: number,
  ) => number;
  auralis_fuzzy_score: (
    qPtr: number,
    qLen: number,
    tPtr: number,
    tLen: number,
  ) => number;
  auralis_find_lyric_index: (
    timesPtr: number,
    count: number,
    currentMs: number,
  ) => number;
  auralis_set_lyric_timings: (timesPtr: number, count: number) => number;
  auralis_query_lyric_index: (currentMs: number) => number;
  auralis_shuffle_indices: (
    outPtr: number,
    len: number,
    seedLo: number,
    seedHi: number,
  ) => number;
  memory: WebAssembly.Memory;
}

const enc = new TextEncoder();
const dec = new TextDecoder("utf-8");

let exportsPromise: Promise<AuralisRustExports> | null = null;
let readyCore: AuralisRustExports | null = null;

function decodeBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function getCore(): Promise<AuralisRustExports> {
  if (!exportsPromise) {
    const wasmBytes = decodeBase64(AURALIS_CORE_WASM_BASE64);
    exportsPromise = WebAssembly.instantiate(
      wasmBytes.buffer as ArrayBuffer,
      {},
    ).then((res) => {
      readyCore = res.instance.exports as unknown as AuralisRustExports;
      return readyCore;
    });
  }
  return exportsPromise;
}

// Eagerly warm Rust WASM core so synchronous hot-path calls (shuffle, lyrics, fuzzy) run at native speed
if (typeof window !== "undefined") {
  void getCore().catch(() => {});
}

function allocStr(core: AuralisRustExports, value: string) {
  const bytes = enc.encode(value);
  const ptr = core.auralis_alloc(bytes.length);
  new Uint8Array(core.memory.buffer, ptr, bytes.length).set(bytes);
  return {
    ptr,
    len: bytes.length,
    free: () => core.auralis_dealloc(ptr, bytes.length),
  };
}

function readResult(core: AuralisRustExports): string {
  const ptr = core.auralis_result_ptr();
  const len = core.auralis_result_len();
  if (!ptr || len === 0) return "";
  return dec.decode(new Uint8Array(core.memory.buffer, ptr, len));
}

export async function rustHashPassword(
  password: string,
  salt: string,
  iterations = 60_000,
): Promise<string> {
  const core = await getCore();
  const p = allocStr(core, password);
  const s = allocStr(core, salt);
  try {
    const code = core.auralis_hash_password(
      p.ptr,
      p.len,
      s.ptr,
      s.len,
      iterations,
    );
    if (code !== 0) throw new Error("Rust PBKDF2 failed");
    return readResult(core);
  } finally {
    p.free();
    s.free();
  }
}

export async function rustVerifyPassword(
  password: string,
  salt: string,
  expectedHash: string,
  iterations = 60_000,
): Promise<boolean> {
  const core = await getCore();
  const p = allocStr(core, password);
  const s = allocStr(core, salt);
  const e = allocStr(core, expectedHash);
  try {
    return (
      core.auralis_verify_password(
        p.ptr,
        p.len,
        s.ptr,
        s.len,
        iterations,
        e.ptr,
        e.len,
      ) === 1
    );
  } finally {
    p.free();
    s.free();
    e.free();
  }
}

export async function rustPkceChallenge(verifier: string): Promise<string> {
  const core = await getCore();
  const v = allocStr(core, verifier);
  try {
    const code = core.auralis_pkce_challenge(v.ptr, v.len);
    if (code !== 0) throw new Error("Rust PKCE failed");
    return readResult(core);
  } finally {
    v.free();
  }
}

export async function rustSignSession(
  payload: string,
  secret: string,
): Promise<string> {
  const core = await getCore();
  const p = allocStr(core, payload);
  const s = allocStr(core, secret);
  try {
    const code = core.auralis_sign_session(p.ptr, p.len, s.ptr, s.len);
    if (code !== 0) throw new Error("Rust session signing failed");
    return readResult(core);
  } finally {
    p.free();
    s.free();
  }
}

export async function rustVerifySession(
  payload: string,
  secret: string,
  signature: string,
): Promise<boolean> {
  const core = await getCore();
  const p = allocStr(core, payload);
  const s = allocStr(core, secret);
  const sig = allocStr(core, signature);
  try {
    return (
      core.auralis_verify_session(
        p.ptr,
        p.len,
        s.ptr,
        s.len,
        sig.ptr,
        sig.len,
      ) === 1
    );
  } finally {
    p.free();
    s.free();
    sig.free();
  }
}

export async function rustFuzzyScore(
  query: string,
  target: string,
): Promise<number> {
  const core = await getCore();
  const q = allocStr(core, query);
  const t = allocStr(core, target);
  try {
    return core.auralis_fuzzy_score(q.ptr, q.len, t.ptr, t.len);
  } finally {
    q.free();
    t.free();
  }
}

export async function rustFindLyricIndex(
  timestampsMs: number[],
  currentMs: number,
): Promise<number> {
  if (timestampsMs.length === 0) return -1;
  const core = await getCore();
  const byteLen = timestampsMs.length * 4;
  const ptr = core.auralis_alloc(byteLen);
  try {
    const view = new Int32Array(core.memory.buffer, ptr, timestampsMs.length);
    for (let i = 0; i < timestampsMs.length; i++) {
      view[i] = timestampsMs[i] | 0;
    }
    return core.auralis_find_lyric_index(
      ptr,
      timestampsMs.length,
      currentMs | 0,
    );
  } finally {
    core.auralis_dealloc(ptr, byteLen);
  }
}

export function rustSetLyricTimingsSync(timestampsMs: number[]): void {
  const core = readyCore;
  if (!core) return;
  if (timestampsMs.length === 0) {
    core.auralis_set_lyric_timings(0, 0);
    return;
  }
  const byteLen = timestampsMs.length * 4;
  const ptr = core.auralis_alloc(byteLen);
  try {
    const view = new Int32Array(core.memory.buffer, ptr, timestampsMs.length);
    for (let i = 0; i < timestampsMs.length; i++) {
      view[i] = timestampsMs[i] | 0;
    }
    core.auralis_set_lyric_timings(ptr, timestampsMs.length);
  } finally {
    core.auralis_dealloc(ptr, byteLen);
  }
}

export function rustQueryLyricIndexSync(currentMs: number): number | null {
  if (!readyCore) return null;
  return readyCore.auralis_query_lyric_index(currentMs | 0);
}

export function rustShuffleArraySync<T>(items: readonly T[]): T[] {
  const len = items.length;
  if (len <= 1) return [...items];
  const core = readyCore;
  if (!core) {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }
  const byteLen = len * 4;
  const ptr = core.auralis_alloc(byteLen);
  try {
    const seedLo = (Math.random() * 0xffffffff) >>> 0;
    const seedHi = (Date.now() ^ (Math.random() * 0xffffffff)) >>> 0;
    core.auralis_shuffle_indices(ptr, len, seedLo, seedHi);
    const view = new Uint32Array(core.memory.buffer, ptr, len);
    const out = new Array<T>(len);
    for (let i = 0; i < len; i++) {
      out[i] = items[view[i]!]!;
    }
    return out;
  } finally {
    core.auralis_dealloc(ptr, byteLen);
  }
}
