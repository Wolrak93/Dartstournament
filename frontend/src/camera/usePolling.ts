import { useEffect, useEffectEvent, useState } from 'react'

/**
 * Sends the request again and again, always `interval` ms after the last answer, so
 * that a slow backend never gets two at the same time. Goes on after an error.
 *
 * Returns the error of the last request, null if it succeeded.
 */
export function usePolling<T>(
  request: () => Promise<T>,
  interval: number,
  onResult: (result: T) => void,
): string | null {
  const [error, setError] = useState<string | null>(null)
  const send = useEffectEvent(request)
  const handleResult = useEffectEvent(onResult)

  useEffect(() => {
    let active = true
    let timer: number | undefined
    const run = async () => {
      let problem: string | null = null
      try {
        const result = await send()
        if (active) handleResult(result)
      } catch (err) {
        // fetch() rejects with a TypeError if it gets no answer.
        problem = err instanceof TypeError ? 'Keine Verbindung zum Server.' : (err as Error).message
      }
      if (!active) return
      setError(problem)
      timer = window.setTimeout(run, interval)
    }
    void run()
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [interval])

  return error
}
