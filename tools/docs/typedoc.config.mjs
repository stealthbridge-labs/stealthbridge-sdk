// The packages' export maps decide what is public; every one of those entries is documented.
import { readFileSync } from "node:fs";
const root = new URL("../../", import.meta.url);
const entries = ["", "packages/react/", "packages/cli/"].flatMap((dir) => {
  const { exports } = JSON.parse(readFileSync(new URL(`${dir}package.json`, root), "utf8"));
  return Object.values(exports).map((e) => {
    const file = new URL(dir + e.types.replace("./dist/", "src/").replace(/\.d\.ts$/, ".ts"), root).pathname;
    return dir === "packages/react/" ? `${file}x` : file;
  });
});
export default {
  entryPoints: entries,
  tsconfig: "tsconfig.json",
  out: "../../artifacts/docs",
  name: "StealthBridge SDK",
  readme: "../../README.md",
  projectDocuments: ["./errors.md"],
  // The proving client's own interface: named by the advanced loader, not for callers.
  intentionallyNotExported: ["UpstreamModule"],
  excludePrivate: true, excludeInternal: true, excludeExternals: true,
  disableGit: true, sourceLinkTemplate: "https://github.com/stealthbridge-labs/stealthbridge-sdk/blob/main/{path}#L{line}",
  validation: { notExported: true, invalidLink: true, invalidPath: false, rewrittenLink: true, notDocumented: true },
  requiredToBeDocumented: ["Class", "Interface", "Function", "Variable", "TypeAlias", "Enum"],
  treatValidationWarningsAsErrors: true,
};
