import { useEffect, useEffectEvent, useState } from 'react'
import { throwComputerVisit } from '../api/client'
import type { ThrownDart } from './engine'

const DART_PAUSE_MS = 1000

export interface ComputerTurn {
  average: number
  remaining: number
  singleOut: boolean
  visit: number // number of visits before this one, tells equal turns apart
}

function pause(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, DART_PAUSE_MS)
  })
}

/**
 * Lets the computer throw dart by dart while there is a turn. Another turn or null stops
 * the old one, so a correction is never followed by a late visit.
 */
export function useComputerTurn(
  turn: ComputerTurn | null,
  onVisit: (darts: ThrownDart[]) => void,
): { darts: ThrownDart[]; error: string | null; retry: () => void } {
  const key = turn === null ? null : JSON.stringify(turn)
  const [attempt, setAttempt] = useState(0)
  const [darts, setDarts] = useState<ThrownDart[]>([])
  const [error, setError] = useState<string | null>(null)
  const finish = useEffectEvent(onVisit)

  useEffect(() => {
    if (key === null) return undefined
    let active = true
    const { average, remaining, singleOut } = JSON.parse(key) as ComputerTurn

    async function throwDarts() {
      const thrown = await throwComputerVisit(average, remaining, singleOut)
      for (let count = 1; count <= thrown.length; count += 1) {
        await pause()
        if (!active) return
        setDarts(thrown.slice(0, count))
      }
      await pause()
      if (active) finish(thrown)
    }

    throwDarts().catch((err: unknown) => {
      if (active) setError(err instanceof Error ? err.message : 'Unbekannter Fehler')
    })
    return () => {
      active = false
      setDarts([])
      setError(null)
    }
  }, [key, attempt])

  return { darts, error, retry: () => setAttempt((count) => count + 1) }
}
