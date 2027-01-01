import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { WS_BASE } from '../api/client'
import type { LiveQuickmatchState, PendingDart, QuickmatchAction } from '../api/types'

const RECONNECT_TIME = 3000
const NO_DARTS: PendingDart[] = []

/** Who enters the darts, as announced by the backend */
interface Control {
  controller: string | null
  match: string
  total_visits: number
  darts: PendingDart[]
}

const NO_CONTROL: Control = { controller: null, match: '', total_visits: 0, darts: NO_DARTS }

type Message =
  | ({ type: 'control' } & Control)
  | ({ type: 'action'; id: number } & QuickmatchAction)

export interface QuickmatchHost {
  /** False until it is known whether a phone enters the darts */
  isReady: boolean
  /** Name of the player whose phone enters the darts, null while the main screen does */
  controller: string | null
  /** Entered on the phone for the current visit, but not confirmed yet */
  darts: PendingDart[]
  takeOver(): void
}

/**
 * Shows the quickmatch of this main screen to the phones and lets one of them control it.
 * Without the backend, the main screen has the entry.
 *
 * @param live - the match as it is shown here
 * @param onAction - carries an action of the phone out and returns the state after it, or
 *                   null if the action does not fit
 */
export function useQuickmatchHost(
  live: LiveQuickmatchState,
  onAction: (action: QuickmatchAction) => LiveQuickmatchState | null,
): QuickmatchHost {
  const [control, setControl] = useState<Control | null>(null)
  const socketRef = useRef<WebSocket | null>(null) // only while it is open
  const publishedRef = useRef<string | null>(null)
  // Until the backend confirms it, as the message may get lost
  const isTakingOverRef = useRef(false)

  const send = useCallback((message: object) => {
    socketRef.current?.send(JSON.stringify(message))
  }, [])

  const publish = useCallback(
    (text: string) => {
      if (socketRef.current === null || publishedRef.current === text) return
      publishedRef.current = text
      send({ type: 'state', state: JSON.parse(text) as LiveQuickmatchState })
    },
    [send],
  )

  const liveText = JSON.stringify(live)
  useEffect(() => publish(liveText), [liveText, publish])

  const onOpen = useEffectEvent(() => {
    publishedRef.current = null
    publish(liveText)
    if (isTakingOverRef.current) send({ type: 'take_over' })
  })

  const onMessage = useEffectEvent((message: Message) => {
    if (message.type === 'control') {
      if (isTakingOverRef.current && message.controller !== null) return
      isTakingOverRef.current = false
      setControl(message)
    } else if (message.type === 'action') {
      const isControlled = control !== null && control.controller !== null
      const next = isControlled ? onAction(message) : null
      // The state first: the phone loads it after the answer
      if (next !== null) publish(JSON.stringify(next))
      send({ type: 'answer', id: message.id, done: next !== null })
    }
  })

  useEffect(() => {
    let current: WebSocket | null = null
    let reconnectTimer: number | undefined

    const connect = () => {
      const ws = new WebSocket(`${WS_BASE}/ws/quickmatch/host`)
      current = ws
      ws.onopen = () => {
        if (ws !== current) return
        socketRef.current = ws
        onOpen()
      }
      ws.onmessage = (ev: MessageEvent<string>) => {
        if (ws === current) onMessage(JSON.parse(ev.data) as Message)
      }
      ws.onclose = () => {
        if (ws !== current) return
        socketRef.current = null
        setControl(NO_CONTROL)
        reconnectTimer = window.setTimeout(connect, RECONNECT_TIME)
      }
      ws.onerror = () => {
        ws.close()
      }
    }

    const disconnect = () => {
      window.clearTimeout(reconnectTimer)
      socketRef.current = null
      const last = current
      current = null
      last?.close()
    }

    // For "back", the browser can keep a page that was left, together with its connection:
    // the phones would go on with a main screen that nobody sees.
    const onPageShow = ({ persisted }: PageTransitionEvent) => {
      if (persisted) connect()
    }

    connect()
    window.addEventListener('pagehide', disconnect)
    window.addEventListener('pageshow', onPageShow)
    return () => {
      window.removeEventListener('pagehide', disconnect)
      window.removeEventListener('pageshow', onPageShow)
      disconnect()
    }
  }, [])

  const takeOver = useCallback(() => {
    isTakingOverRef.current = true
    setControl(NO_CONTROL)
    send({ type: 'take_over' })
  }, [send])

  const isCurrent = control?.match === live.match && control.total_visits === live.total_visits
  return {
    isReady: control !== null,
    controller: control?.controller ?? null,
    darts: isCurrent ? control.darts : NO_DARTS,
    takeOver,
  }
}
