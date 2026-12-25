/**
 * How much of a limit is used. Rounded down to a tenth, so a budget never looks full before it
 * is, and small amounts never look like nothing.
 */
export function shareUsed(used: bigint, limit: bigint): { label: string; width: string } {
  if (limit <= 0n || used <= 0n) return { label: "0%", width: "0" };
  const tenths = Number((used * 1000n) / limit);
  if (tenths === 0) return { label: "under 0.1%", width: "3px" };
  return { label: `${tenths / 10}%`, width: `max(3px, ${Math.min(100, tenths / 10)}%)` };
}
