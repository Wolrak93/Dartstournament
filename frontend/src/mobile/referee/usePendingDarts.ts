import { useCallback, useEffect, useRef } from 'react'
import { sendPendingDarts } from '../../api/client'
import type { PendingDart } from '../../api/types'

/**
 * Shows the entered darts on the laptop. Only one request runs at a time, and
 * afterwards only the newest darts are sent, so they can never arrive out of order.
 */
export function usePendingDarts(
  matchId: number,
  knownVisits: number,
): (darts: PendingDart[]) => void {
  const isSending = useRef(false)
  const next = useRef<PendingDart[] | null>(null)
  const visits = useRef(knownVisits)

  useEffect(() => {
    visits.current = knownVisits
    // Darts of an earlier visit are of no interest any more.
    next.current = null
  }, [knownVisits])

  return useCallback(
    (darts) => {
      next.current = darts
      const sendNext = async () => {
        if (isSending.current) return
        isSending.current = true
        while (next.current !== null) {
          const { current } = next
          next.current = null
          // The display must never block the entry.
          await sendPendingDarts(matchId, visits.current, current).catch(() => undefined)
        }
        isSending.current = false
      }
      void sendNext()
    },
    [matchId],
  )
}
