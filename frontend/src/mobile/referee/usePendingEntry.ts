import { useCallback, useEffect, useRef } from 'react'

/**
 * Shows an entry that is not confirmed yet (darts or bull throw) on the laptop. Only one
 * request runs at a time, and afterwards only the newest entry is sent, so they can
 * never arrive out of order.
 */
export function usePendingEntry<T extends object>(
  /** Must be a stable reference. */
  send: (knownVisits: number, entry: T) => Promise<void>,
  knownVisits: number,
): (entry: T) => void {
  const isSending = useRef(false)
  const next = useRef<T | null>(null)
  const visits = useRef(knownVisits)

  useEffect(() => {
    visits.current = knownVisits
    // Entries of an earlier visit are of no interest any more.
    next.current = null
  }, [knownVisits])

  return useCallback(
    (entry) => {
      next.current = entry
      const sendNext = async () => {
        if (isSending.current) return
        isSending.current = true
        while (next.current !== null) {
          const { current } = next
          next.current = null
          // The display must never block the entry.
          await send(visits.current, current).catch(() => undefined)
        }
        isSending.current = false
      }
      void sendNext()
    },
    [send],
  )
}
