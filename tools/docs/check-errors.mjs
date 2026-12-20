// Every PrivateErrorCode has a row on the errors page, and no row is for a code that doesn't exist.
import { readFileSync } from "node:fs";
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const union = read("../../src/private/types.ts").match(/export type PrivateErrorCode =([\s\S]*?);\n/)[1].replace(/\/\*[\s\S]*?\*\//g, "");
const codes = new Set([...union.matchAll(/"([A-Z_]+)"/g)].map((m) => m[1]));
const rows = new Set([...read("./errors.md").matchAll(/^\| `([A-Z_]+)`/gm)].map((m) => m[1]));
const wrong = [...codes].filter((c) => !rows.has(c)).map((c) => `missing: ${c}`).concat([...rows].filter((c) => !codes.has(c)).map((c) => `unknown: ${c}`));
if (wrong.length) { console.error(wrong.join("\n")); process.exit(1); }
console.log(`${codes.size} error codes documented`);
