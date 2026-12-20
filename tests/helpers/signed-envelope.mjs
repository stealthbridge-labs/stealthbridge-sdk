/** A readable signed v1 transaction envelope (one signature), as a wallet or the relay returns. */
export function signedEnvelope(n = 1) {
  const b = Buffer.alloc(4 + 64 + 4 + 72);
  b.writeUInt32BE(2, 0); b.writeUInt32BE(n, 4); b.writeUInt32BE(1, 68); b.writeUInt32BE(64, 76);
  return b.toString("base64");
}
