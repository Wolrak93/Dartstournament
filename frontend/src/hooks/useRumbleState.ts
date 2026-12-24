import { useEffect, useState } from 'react'
import { getRumbleState } from '../api/client'
import type { RumbleState } from '../api/types'
import { useWebSocket } from './useWebSocket'

/** Keeps the state of an overview up to date with the events of the Rumble. */
export function useRumbleState(initial: RumbleState): RumbleState {
  const { rumble_id: rumbleId } = initial
  const { lastEvent } = useWebSocket('rumble', rumbleId)
  const [loaded, setLoaded] = useState<RumbleState | null>(null)

  // Events only signal a change. A new overview loads again as well, because it may
  // be newer or older than the last loaded state.
  useEffect(() => {
    if (lastEvent === null) return undefined
    let cancelled = false
    getRumbleState(rumbleId)
      .then((next) => {
        if (!cancelled) setLoaded(next)
      })
      // Keep the last known state; the next event or reconnect loads again.
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [rumbleId, lastEvent, initial])

  return loaded ?? initial
}
