/** Remaining score in finish mode, after darts that nobody has confirmed yet. */
export function remainingText(remaining: number, pendingTotal: number): string {
  const left = remaining - pendingTotal
  return left < 0 ? 'Überworfen' : `Rest ${left}`
}

export const visitsLeftText = (visitsLeft: number): string =>
  `noch ${visitsLeft} ${visitsLeft === 1 ? 'Aufnahme' : 'Aufnahmen'}`
