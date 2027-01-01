import { useCallback, useEffect, useRef, useState } from 'react'
import type { CameraState as ProgramState } from '../api/types'
import { WS_BASE } from '../api/client'
import { randomId } from '../utils/randomId'
import type { CameraDart } from './slots'

// 'elsewhere': another device gets the darts
export type CameraState = ProgramState | 'elsewhere'

export interface CameraEntry {
  state: CameraState
  isOn: boolean
  /** False from the end of a connection until the new one has answered the entry */
  isConnected: boolean
  /** Time (performance.now()) after which darts may not have arrived, null while all do */
  missingSince: number | null
  darts: CameraDart[]
  removeDart(id: number): void
  reportEmpty(): void
  /** Lets this device instead of another one get the darts for its entry. */
  takeOver(): void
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

/** Whether the message was sent after the backend had received this entry. */
const isAnswerTo = (data: CameraData, entry: Visit | null) =>
  entry === null ||
  data.state === 'elsewhere' ||
  (data.game === entry.game && data.leg === entry.leg && data.visit === entry.visit)

const RECONNECT_TIME = 3000
const PING_INTERVAL = 5000
const ANSWER_TIME = 3000
const TIMER_TOLERANCE = 500

// Once per page load
const CLIENT_ID = randomId()

/**
 * Darts of the cameras for the visit that this device enters. Reconnects after 3 s, or at
 * once if the connection is dead or the page becomes visible again.
 *
 * @param entry - the visit being entered, null while this device enters none.
 *                `visit` is the number of visits of the leg that were already recorded.
 */
export function useCameraEntry(entry: Visit | null): CameraEntry {
  const game = entry?.game ?? null
  const leg = entry?.leg ?? null
  const visit = entry?.visit ?? null

  const [data, setData] = useState(NO_DATA)
  const [isConnected, setIsConnected] = useState(true)
  const [missingSince, setMissingSince] = useState<number | null>(null)
  // The darts of an earlier answer must not show up again, e.g. after going back a visit
  const [answeredEntry, setAnsweredEntry] = useState({ game, leg, visit })
  if (answeredEntry.game !== game || answeredEntry.leg !== leg || answeredEntry.visit !== visit) {
    setAnsweredEntry({ game, leg, visit })
    // Opening a game takes the cameras from another device
    const isTakingOver =
      data.state === 'elsewhere' && game !== null && game !== answeredEntry.game
    const state = isTakingOver ? 'starting' : data.state
    setData({ ...data, state, game: null, darts: NO_DARTS })
  }

  const socketRef = useRef<WebSocket | null>(null) // only while it is open
  const entryRef = useRef<Visit | null>(null)
  // The backend still has to learn that this entry was opened, not only reconnected. Until
  // its answer, as a dead connection may have lost the message.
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
    // A socket that was given up can still have events; only those of this one count
    let current: WebSocket | null = null
    let lastMessageAt = -Infinity
    let reconnectTimer: number | undefined
    let pingTimer: number | undefined
    let answerTimer: number | undefined // while a ping waits for an answer

    const stopAnswerTimer = () => {
      window.clearTimeout(answerTimer)
      answerTimer = undefined
    }

    const lose = () => {
      socketRef.current = null
      window.clearInterval(pingTimer)
      stopAnswerTimer()
      setIsConnected(false)
      setMissingSince((previous) => previous ?? lastMessageAt)
    }

    /** A dead connection reports nothing by itself, e.g. after a phone was asleep. */
    const ping = () => {
      stopAnswerTimer()
      send({ type: 'ping' })
      const sentAt = Date.now()
      answerTimer = window.setTimeout(() => {
        answerTimer = undefined
        // The page looks again when it becomes visible
        if (document.visibilityState === 'hidden') return
        if (Date.now() - sentAt > ANSWER_TIME + TIMER_TOLERANCE) {
          ping() // the device was asleep: the answer can still wait behind this timer
          return
        }
        lose()
        // Its onclose can take long
        current?.close()
        connect()
      }, ANSWER_TIME)
    }

    const connect = () => {
      const ws = new WebSocket(`${WS_BASE}/ws/camera`)
      current = ws

      ws.onopen = () => {
        if (ws !== current) return
        socketRef.current = ws
        isResendDueRef.current = true
        sendEntry()
        pingTimer = window.setInterval(() => {
          if (answerTimer === undefined) ping()
        }, PING_INTERVAL)
      }

      ws.onmessage = (ev: MessageEvent<string>) => {
        if (ws !== current) return
        lastMessageAt = performance.now()
        stopAnswerTimer()
        const message = JSON.parse(ev.data) as { type: string; data: CameraData }
        if (message.type !== 'camera') return
        setData(message.data)
        if (!isAnswerTo(message.data, entryRef.current)) return
        isOpeningRef.current = false
        setIsConnected(true)
        setMissingSince((previous) =>
          message.data.state === 'elsewhere' ? (previous ?? lastMessageAt) : null,
        )
      }

      ws.onclose = () => {
        if (ws !== current) return
        lose()
        reconnectTimer = window.setTimeout(() => {
          reconnectTimer = undefined
          connect()
        }, RECONNECT_TIME)
      }

      ws.onerror = () => {
        ws.close()
      }
    }

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') return
      if (socketRef.current !== null) {
        ping()
      } else if (reconnectTimer !== undefined) {
        window.clearTimeout(reconnectTimer)
        reconnectTimer = undefined
        connect()
      }
    }

    connect()
    document.addEventListener('visibilitychange', onVisibilityChange)

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.clearTimeout(reconnectTimer)
      window.clearInterval(pingTimer)
      stopAnswerTimer()
      socketRef.current = null
      const last = current
      current = null
      last?.close()
    }
  }, [send, sendEntry])

  const removeDart = useCallback(
    (id: number) => {
      removedRef.current.darts.push(id)
      send({ type: 'remove', dart: id })
    },
    [send],
  )
  const reportEmpty = useCallback(() => send({ type: 'board_empty' }), [send])
  const takeOver = useCallback(() => {
    if (entryRef.current === null) return
    isOpeningRef.current = true
    sendEntry()
  }, [sendEntry])

  const isAnswer = data.game === game && data.leg === leg && data.visit === visit
  return {
    state: data.state,
    isOn: data.state !== 'off' && data.state !== 'elsewhere',
    isConnected,
    missingSince,
    darts: game !== null && isAnswer ? data.darts : NO_DARTS,
    removeDart,
    reportEmpty,
    takeOver,
  }
}
