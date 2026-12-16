// After `changeset version`: keep src/index.ts SDK_VERSION equal to package.json.
import { readFileSync, writeFileSync } from "node:fs";
const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const path = new URL("../src/index.ts", import.meta.url);
const src = readFileSync(path, "utf8");
const next = src.replace(/export const SDK_VERSION = "[^"]+";/, `export const SDK_VERSION = "${version}";`);
if (next === src && !src.includes(`SDK_VERSION = "${version}"`)) throw new Error("SDK_VERSION not found in src/index.ts");
writeFileSync(path, next);
// changeset version updates package.json only; keep the lockfile's own version in step.
const lockPath = new URL("../package-lock.json", import.meta.url);
const lock = JSON.parse(readFileSync(lockPath, "utf8"));
lock.version = version;
if (lock.packages?.[""]) lock.packages[""].version = version;
writeFileSync(lockPath, JSON.stringify(lock, null, 2) + "\n");
console.log(`SDK_VERSION = ${version} (package-lock.json too)`);
