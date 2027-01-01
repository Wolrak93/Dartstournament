import { useEffect, useRef, useState } from 'react'
import { WS_BASE } from '../api/client'

export interface WsEvent {
  type: string
  data: unknown
}

/**
 * Connects to a WebSocket channel and returns the latest event plus connection
 * state. Automatically reconnects after 3 s on unexpected disconnect.
 *
 * @param channel - 'match', 'rumble', 'tournament' or 'quickmatch'
 * @param id      - match_id, rumble_id or tournament_id to subscribe to; 'live' for the
 *                  only quickmatch
 * @param onEvent - called for every single event; `lastEvent` can skip some if
 *                  several arrive before the next render
 */
export function useWebSocket(
  channel: 'match' | 'rumble' | 'tournament' | 'quickmatch',
  id: number | 'live',
  onEvent?: (event: WsEvent) => void,
): { lastEvent: WsEvent | null; isConnected: boolean } {
  const [lastEvent, setLastEvent] = useState<WsEvent | null>(null)
  const [isConnected, setIsConnected] = useState(false)
  const wsRef = useRef<WebSocket | null>(null)
  const reconnectTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // A new callback must not open a new connection.
  const onEventRef = useRef(onEvent)
  useEffect(() => {
    onEventRef.current = onEvent
  })

  useEffect(() => {
    let cancelled = false

    const connect = () => {
      if (cancelled) return
      const ws = new WebSocket(`${WS_BASE}/ws/${channel}/${id}`)
      wsRef.current = ws

      ws.onopen = () => {
        if (!cancelled) setIsConnected(true)
      }

      ws.onmessage = (ev: MessageEvent<string>) => {
        if (!cancelled) {
          const event = JSON.parse(ev.data) as WsEvent
          setLastEvent(event)
          onEventRef.current?.(event)
        }
      }

      ws.onclose = () => {
        if (!cancelled) {
          setIsConnected(false)
          reconnectTimer.current = setTimeout(connect, 3000)
        }
      }

      ws.onerror = () => {
        ws.close()
      }
    }

    connect()

    return () => {
      cancelled = true
      if (reconnectTimer.current !== null) clearTimeout(reconnectTimer.current)
      wsRef.current?.close()
    }
  }, [channel, id])

  return { lastEvent, isConnected }
}
