// Builds examples/nextjs-starter against the packages as they would be
// published: packs the SDK and the React package, installs the tarballs in a
// copy of the starter and runs its production build.
//   node scripts/build-starter.mjs [folder to build in]
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const work = process.argv[2] ? path.resolve(process.argv[2]) : mkdtempSync(path.join(tmpdir(), "stealthbridge-starter-"));
const run = (command, args, cwd) => execFileSync(command, args, { cwd, stdio: "inherit", env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" } });
const pack = (dir) => path.join(work, JSON.parse(execFileSync("npm", ["pack", "--json", "--pack-destination", work], { cwd: dir }).toString())[0].filename);

const skip = new Set(["node_modules", ".next", "spp"]);
cpSync(path.join(root, "examples/nextjs-starter"), work, { recursive: true, filter: (f) => !skip.has(path.basename(f)) });
const file = path.join(work, "package.json");
const manifest = JSON.parse(readFileSync(file, "utf8"));
const sdk = `file:${pack(root)}`;
manifest.dependencies["@stealthbridge/sdk"] = sdk;
manifest.dependencies["@stealthbridge/react"] = `file:${pack(path.join(root, "packages/react"))}`;
writeFileSync(file, JSON.stringify(manifest, null, 2) + "\n");
run("npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund"], work);
run("npm", ["run", "build"], work);
console.log(`Starter built in ${work}`);
