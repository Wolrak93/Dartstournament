import { useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import type { WsEvent } from './useWebSocket'

/**
 * Event handler for the overview pages: opens a match as soon as its referee selects a
 * player for the bull throw on the phone, and the Rumble as soon as it is started there,
 * so that nobody has to walk to the laptop.
 */
export function useOpenRefereedMatch(): (event: WsEvent) => void {
  const navigate = useNavigate()
  return useCallback(
    (event) => {
      if (event.type === 'match_opened') {
        const { match_id: matchId } = event.data as { match_id: number }
        navigate(`/bull-throw/${matchId}`)
      } else if (event.type === 'rumble_opened') {
        const { rumble_id: rumbleId } = event.data as { rumble_id: number }
        navigate(`/rumble/${rumbleId}`)
      }
    },
    [navigate],
  )
}
