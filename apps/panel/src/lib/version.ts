// compareVersions compares dotted version strings like "v0.2.0" vs "0.10.1".
// Returns >0 if a>b, <0 if a<b, 0 if equal. Non-numeric parts compare as 0.
export function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split(/[.-]/).map((s) => parseInt(s, 10));
  const pb = b.replace(/^v/i, '').split(/[.-]/).map((s) => parseInt(s, 10));
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    const nx = Number.isNaN(x) ? 0 : x;
    const ny = Number.isNaN(y) ? 0 : y;
    if (nx !== ny) return nx - ny;
  }
  return 0;
}
