import { useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import type { WsEvent } from './useWebSocket'

/**
 * Event handler for the overview pages: opens a match as soon as its referee has
 * recorded the bull throw on the phone, so that nobody has to walk to the laptop.
 */
export function useOpenRefereedMatch(): (event: WsEvent) => void {
  const navigate = useNavigate()
  return useCallback(
    (event) => {
      if (event.type !== 'match_opened') return
      const { match_id: matchId } = event.data as { match_id: number }
      navigate(`/bull-throw/${matchId}`)
    },
    [navigate],
  )
}
