import { useEffect, useState } from 'react'
import { getBetting } from '../api/client'
import type { BettingOverview } from '../api/types'

/**
 * Loads pots, odds and leaderboard for the main screen, again on every change of
 * `refresh`. Returns null until the first success: a betting problem must never
 * block the referee, so errors only keep the last known data.
 */
export function useBetting(
  tournamentId: number | null,
  refresh: unknown,
): BettingOverview | null {
  const [overview, setOverview] = useState<BettingOverview | null>(null)

  useEffect(() => {
    if (tournamentId === null) return undefined
    let cancelled = false
    getBetting(tournamentId)
      .then((next) => {
        if (!cancelled) setOverview(next)
      })
      .catch((err: unknown) => {
        console.warn('[useBetting] Loading failed:', err)
      })
    return () => {
      cancelled = true
    }
  }, [tournamentId, refresh])

  return overview
}
