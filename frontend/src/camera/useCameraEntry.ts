import { useCallback, useEffect, useRef, useState } from 'react'
import type { CameraState as ProgramState } from '../api/types'
import { WS_BASE } from '../api/client'
import type { CameraDart } from './slots'

// 'elsewhere': another device gets the darts
export type CameraState = ProgramState | 'elsewhere'

export interface CameraEntry {
  state: CameraState
  isOn: boolean
  darts: CameraDart[]
  removeDart(id: number): void
  reportEmpty(): void
}

export interface Visit {
  game: string
  leg: number
  visit: number
}

interface CameraData {
  state: CameraState
  game: string | null
  leg: number | null
  visit: number | null
  darts: CameraDart[]
}

const NO_DARTS: CameraDart[] = []
const NO_DATA: CameraData = { state: 'off', game: null, leg: null, visit: null, darts: NO_DARTS }

// Once per page load. Not crypto.randomUUID: phones use http, where it does not exist.
const CLIENT_ID = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`

/**
 * Darts of the cameras for the visit that this device enters. Reconnects after 3 s.
 *
 * @param entry - the visit being entered, null while this device enters none.
 *                `visit` is the number of visits of the leg that were already recorded.
 */
export function useCameraEntry(entry: Visit | null): CameraEntry {
  const game = entry?.game ?? null
  const leg = entry?.leg ?? null
  const visit = entry?.visit ?? null

  const [data, setData] = useState(NO_DATA)
  // The darts of an earlier answer must not show up again, e.g. after going back a visit
  const [answeredEntry, setAnsweredEntry] = useState({ game, leg, visit })
  if (answeredEntry.game !== game || answeredEntry.leg !== leg || answeredEntry.visit !== visit) {
    setAnsweredEntry({ game, leg, visit })
    setData((previous) => ({ ...previous, game: null, darts: NO_DARTS }))
  }

  const socketRef = useRef<WebSocket | null>(null) // only while it is open
  const entryRef = useRef<Visit | null>(null)
  // The backend still has to learn that this entry was opened, not only reconnected
  const isOpeningRef = useRef(false)
  // Deleted darts of this game. A remove sent while the connection is down or dead is
  // lost, so they are sent again on a new connection; doing it twice does no harm.
  const removedRef = useRef<{ game: string | null; darts: number[] }>({ game: null, darts: [] })
  const isResendDueRef = useRef(false)

  const send = useCallback((message: object) => {
    socketRef.current?.send(JSON.stringify(message))
  }, [])

  const sendEntry = useCallback(() => {
    if (socketRef.current === null || entryRef.current === null) return
    const opened = isOpeningRef.current
    send({ type: 'entry', client: CLIENT_ID, opened, ...entryRef.current })
    isOpeningRef.current = false
    // Only after the entry: the backend ignores a remove from a client without one
    if (isResendDueRef.current) {
      isResendDueRef.current = false
      removedRef.current.darts.forEach((dart) => send({ type: 'remove', dart }))
    }
  }, [send])

  useEffect(() => {
    const previous = entryRef.current
    if (game === null || leg === null || visit === null) {
      entryRef.current = null
      return
    }
    // Effects can run twice
    if (previous?.game === game && previous.leg === leg && previous.visit === visit) return
    entryRef.current = { game, leg, visit }
    if (previous?.game !== game) isOpeningRef.current = true
    if (removedRef.current.game !== game) removedRef.current = { game, darts: [] }
    sendEntry()
  }, [game, leg, visit, sendEntry])

  useEffect(() => {
    let cancelled = false
    let timer: number | undefined
    let ws: WebSocket

    const connect = () => {
      ws = new WebSocket(`${WS_BASE}/ws/camera`)

      ws.onopen = () => {
        if (cancelled) return
        socketRef.current = ws
        isResendDueRef.current = true
        sendEntry()
      }

      ws.onmessage = (ev: MessageEvent<string>) => {
        if (cancelled) return
        const message = JSON.parse(ev.data) as { type: string; data: CameraData }
        if (message.type === 'camera') setData(message.data)
      }

      ws.onclose = () => {
        if (cancelled) return
        socketRef.current = null
        timer = window.setTimeout(connect, 3000)
      }

      ws.onerror = () => {
        ws.close()
      }
    }

    connect()

    return () => {
      cancelled = true
      window.clearTimeout(timer)
      socketRef.current = null
      ws.close()
    }
  }, [sendEntry])

  const removeDart = useCallback(
    (id: number) => {
      removedRef.current.darts.push(id)
      send({ type: 'remove', dart: id })
    },
    [send],
  )
  const reportEmpty = useCallback(() => send({ type: 'board_empty' }), [send])

  const isAnswer = data.game === game && data.leg === leg && data.visit === visit
  return {
    state: data.state,
    isOn: data.state !== 'off' && data.state !== 'elsewhere',
    darts: game !== null && isAnswer ? data.darts : NO_DARTS,
    removeDart,
    reportEmpty,
  }
}
