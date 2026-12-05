// StealthBridge's own Testnet pools (rails.personal-shielded-pool.stealthbridgePools)
// against the SDK pin: same set, code, token, ledger and attachment. Shared by
// check-privacy-lock.mjs (live lock) and tests/upstream-pin.test.mjs (offline).
export function ownPoolDrift(lockPersonal, rail) {
  const failures = [];
  const lockOwn = (lockPersonal.stealthbridgePools?.contracts ?? []).filter((c) => c.role === "pool");
  const sdkOwn = rail.stealthbridgePools ?? [];
  if (sdkOwn.length !== lockOwn.length) failures.push(`stealthbridge pools: SDK ${sdkOwn.length} vs lock ${lockOwn.length}`);
  for (const c of lockOwn) {
    const p = sdkOwn.find((x) => x.id === c.id);
    if (!p) { failures.push(`stealthbridge pool ${c.id} missing from the SDK`); continue; }
    const want = { asset: c.asset, token: c.tokenContractId, wasmSha256: c.wasmSha256, policy: c.policy, globalViewKey: c.gvk,
      deploymentLedger: c.deploymentLedger, verifier: c.constructor?.verifier, aspMembership: c.constructor?.aspMembership,
      aspNonMembership: c.constructor?.aspNonMembership, kdfDomain: c.constructor?.kdfDomain };
    const have = { ...p, ...p.attachedTo };
    for (const [k, v] of Object.entries(want)) if (have[k] !== v) failures.push(`stealthbridge pool ${c.id} ${k}: SDK ${have[k]} != lock ${v}`);
  }
  return failures;
}
