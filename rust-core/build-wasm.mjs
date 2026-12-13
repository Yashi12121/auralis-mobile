import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const rustDir = import.meta.dirname;

console.log("[rust-core] Building auralis_core.wasm (release, wasm32-unknown-unknown)...");
execSync("cargo build --release --target wasm32-unknown-unknown", {
  cwd: rustDir,
  stdio: "inherit",
});

const wasmPath = path.join(
  rustDir,
  "target",
  "wasm32-unknown-unknown",
  "release",
  "auralis_core.wasm",
);
const bytes = fs.readFileSync(wasmPath);
const base64 = bytes.toString("base64");

const outFile = path.join(root, "src", "mobile", "rustCoreWasm.ts");
fs.writeFileSync(
  outFile,
  `// Auto-generated from rust-core/src/lib.rs (${bytes.length} bytes WASM)\nexport const AURALIS_CORE_WASM_BASE64 = "${base64}";\n`,
  "utf8",
);

console.log(
  `[rust-core] Embedded ${bytes.length} bytes -> ${path.relative(root, outFile)}`,
);
