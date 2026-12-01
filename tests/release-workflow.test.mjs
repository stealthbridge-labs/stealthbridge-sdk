import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("publishing is tag-triggered, prerelease-only, next dist-tag, provenance, no long-lived token", async () => {
  const wf = await readFile(new URL("../.github/workflows/release.yml", import.meta.url), "utf8");
  assert.match(wf, /tags: \["sdk-v\*"\]/);
  assert.match(wf, /id-token: write/);
  assert.match(wf, /-next\\\.\[0-9\]\+\$/);
  assert.match(wf, /npm publish --tag next --provenance --access public/);
  assert.doesNotMatch(wf, /NODE_AUTH_TOKEN|NPM_TOKEN|--tag latest/);
  const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(pkg.publishConfig.tag, "next");
  assert.equal(pkg.publishConfig.provenance, true);
});
