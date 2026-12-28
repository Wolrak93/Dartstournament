import type { MatchStateResponse } from '../api/types'
import doubleOutTable from '../data/double_out_checkouts.json'
import singleOutTable from '../data/single_out_checkouts.json'

function targetValue(target: string): number {
  if (target === 'BE') return 50
  if (target === 'B') return 25
  if (target.startsWith('T')) return Number(target.slice(1)) * 3
  if (target.startsWith('D')) return Number(target.slice(1)) * 2
  return Number(target)
}

/** Whether a Double-Out checkout is possible with the darts that are left in the visit. */
export function canCheckout(remaining: number, dartsLeft: number): boolean {
  if (dartsLeft < 1) return false
  const table: string[][] = doubleOutTable
  const path = table[remaining]?.[3 - dartsLeft]?.trim() ?? ''
  return path !== '' && !path.startsWith('No Finish')
}

/**
 * Suggestion from the fixed tables for all darts that are left in the visit, in the
 * same style as the calculated ones: "T20 D20" or "T20 T19 → Rest 40".
 * Returns null if the tables have no entry, e.g. after a bust.
 */
export function tableCheckoutText(
  remaining: number,
  dartsLeft: number,
  singleOut: boolean,
): string | null {
  const table: string[][] = singleOut ? singleOutTable : doubleOutTable
  // Table layout per entry: [3-dart path, 2-dart path, 1-dart path, score]
  const path = table[remaining]?.[3 - dartsLeft]?.trim()
  if (!path || path === 'No Finish') return null

  // "No Finish (X)": X is only the first dart of a setup
  const target = path.match(/^No Finish \((.+)\)$/)?.[1]
  if (target === undefined) return path
  const leave = remaining - targetValue(target)
  const following = dartsLeft > 1 ? tableCheckoutText(leave, dartsLeft - 1, singleOut) : null
  return `${target} ${following ?? `→ Rest ${leave}`}`
}

/**
 * Checkout suggestion for the player who is throwing, also in the middle of a visit.
 *
 * @param remaining - score of the player's team before the visit
 * @param pending   - darts already entered, but not confirmed
 */
export function currentCheckoutText(
  state: Pick<MatchStateResponse, 'checkout_plan' | 'single_out_mode'> & {
    checkout_suggestion: { text: string } | null
  },
  remaining: number,
  pending: { total: number; count: number },
): string | null {
  if (pending.count === 0) return state.checkout_suggestion?.text ?? null
  const left = remaining - pending.total
  const dartsLeft = 3 - pending.count
  if (state.checkout_plan != null) {
    // Never mixed with the fixed tables; no entry e.g. after a bust
    return state.checkout_plan[dartsLeft]?.[left] ?? null
  }
  return tableCheckoutText(left, dartsLeft, state.single_out_mode)
}

/**
 * Second suggestion, for a finish in this visit: "Jetzt: T20 D20". Returns null if no
 * finish is possible or if it is the same as the normal suggestion.
 */
export function currentFinishText(
  state: Pick<MatchStateResponse, 'finish_plan'>,
  remaining: number,
  pending: { total: number; count: number },
): string | null {
  const text = state.finish_plan[3 - pending.count]?.[remaining - pending.total]
  return text === undefined ? null : `Jetzt: ${text}`
}
