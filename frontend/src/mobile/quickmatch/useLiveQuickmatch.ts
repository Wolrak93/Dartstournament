import { useCallback, useEffect, useRef, useState } from 'react'
import { getLiveQuickmatch } from '../../api/client'
import type { LiveQuickmatch } from '../../api/types'
import { useWebSocket } from '../../hooks/useWebSocket'

/**
 * The quickmatch of the main screen, always up to date.
 *
 * `quickmatch` is undefined while it is loaded and null if there is none.
 */
export function useLiveQuickmatch() {
  const { lastEvent } = useWebSocket('quickmatch', 'live')
  const [quickmatch, setQuickmatch] = useState<LiveQuickmatch | null | undefined>(undefined)
  const [hasFailed, setHasFailed] = useState(false)
  const startedLoads = useRef(0)
  const shownLoad = useRef(0)

  // Events and own actions both load. An older answer never replaces a newer one, but
  // it counts while the newer one is missing.
  const load = useCallback(async (): Promise<LiveQuickmatch | null> => {
    startedLoads.current += 1
    const ownLoad = startedLoads.current
    const { quickmatch: next } = await getLiveQuickmatch()
    if (ownLoad > shownLoad.current) {
      shownLoad.current = ownLoad
      setQuickmatch(next)
      setHasFailed(false)
    }
    return next
  }, [])

  const refresh = useCallback(() => {
    load().catch(() => setHasFailed(true))
  }, [load])

  useEffect(() => refresh(), [refresh, lastEvent])

  // A locked phone misses events.
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') refresh()
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => document.removeEventListener('visibilitychange', onVisibilityChange)
  }, [refresh])

  return { quickmatch, hasFailed, load, refresh }
}
