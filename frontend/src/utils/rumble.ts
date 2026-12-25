/**
 * Remaining score in finish mode, after darts that nobody has confirmed yet.
 * With the own number (target), it is named as soon as the finish has begun.
 */
export function remainingText(
  remaining: number,
  pendingTotal: number,
  target: number | null = null,
): string {
  const left = remaining - pendingTotal
  if (left < 0) return 'Überworfen'
  return target === null || left === target ? `Rest ${left}` : `Rest ${left} von ${target}`
}

/** Points that are still needed in this visit to beat the hurdle. */
export function neededText(hurdle: number, pendingTotal: number): string {
  const needed = hurdle + 1 - pendingTotal
  return needed > 0 ? `noch min ${needed}` : 'Hürde geschafft'
}

export const visitsLeftText = (visitsLeft: number): string =>
  `noch ${visitsLeft} ${visitsLeft === 1 ? 'Aufnahme' : 'Aufnahmen'}`
