// Puts the pinned proving client under public/spp, with only the circuits the
// Testnet pools use (the package ships about 270 MB of them). The browser
// checks every file against the hashes in the SDK before it uses it.
import { cp, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const from = path.resolve(path.dirname(fileURLToPath(import.meta.resolve("stellar-private-payments"))), "..");
const to = path.resolve("public/spp");
await rm(to, { recursive: true, force: true });
await mkdir(to, { recursive: true });
await cp(path.join(from, "js"), path.join(to, "js"), { recursive: true });
await cp(path.join(from, "dist"), path.join(to, "dist"), {
  recursive: true,
  filter: (file) => !file.endsWith(".d.ts") && (!/[/\\]circuits[/\\]/.test(file) || /(circuits\.json|keyOwnership[._].*|policy_tx_2_2_B[._](?!gvk).*)$/.test(file)),
});
console.log("Proving client copied to public/spp");
