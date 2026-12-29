// The same sum the contract does, in plain numbers. Used by the demo page, and by the tests as an
// independent check on the encrypted version.
export const FULL = 10_000n;
export const MAX_DEPTH = 3;

/**
 * registers: { [companyId]: [{ company?: id, person?: number, stake: basis points }] }
 * Returns every path from the target to a person, each person's total (100% = 1e12), and the answer.
 */
export function lookThrough({ registers, target, limitBps, inclusive = true }) {
  const paths = [];
  const involved = new Set();
  const walk = (id, weight, depth, trail) => {
    if (!registers[id]) throw new Error('No register for company ' + id);
    involved.add(id);
    for (const line of registers[id]) {
      const w = weight * BigInt(line.stake);
      if (line.company) {
        if (depth === MAX_DEPTH) throw new Error('TooDeep');
        walk(line.company, w, depth + 1, [...trail, line.company]);
      } else {
        paths.push({ person: line.person, weight: w * FULL ** BigInt(MAX_DEPTH - depth), trail });
      }
    }
  };
  walk(target, 1n, 1, []);
  const totals = new Map();
  for (const p of paths) totals.set(p.person, (totals.get(p.person) ?? 0n) + p.weight);
  const limit = BigInt(limitBps) * 100_000_000n;
  const over = [...totals].filter(([, t]) => (inclusive ? t >= limit : t > limit));
  const invalid = [...involved].filter((id) => !isValid(registers[id]));
  return { paths, totals, over, invalid, cleared: paths.length > 0 && !over.length && !invalid.length };
}

export function isValid(lines) {
  return (
    lines.every((l) => l.stake <= 10_000 && (l.company || l.person || l.stake === 0)) &&
    lines.reduce((s, l) => s + l.stake, 0) === 10_000
  );
}
