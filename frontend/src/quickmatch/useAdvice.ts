import { useEffect, useState } from 'react'
import { getQuickmatchAdvice } from '../api/client'
import type { QuickmatchAdvice } from '../api/types'
import { tableCheckoutText } from '../utils/checkout'

/** Start of a visit of a human; playerId is null for a guest. */
export interface Situation {
  playerId: number | null
  remaining: number
  singleOut: boolean
}

function adviceFromTables({ remaining, singleOut }: Situation): QuickmatchAdvice {
  const text = tableCheckoutText(remaining, 3, singleOut)
  return {
    checkout_suggestion: text === null ? null : { text },
    checkout_plan: null,
    finish_plan: {},
  }
}

/** Checkout suggestions for a visit; null while they are loaded or without a situation. */
export function useAdvice(situation: Situation | null): QuickmatchAdvice | null {
  // As text, so that an equal situation is not loaded again
  const key = situation === null ? null : JSON.stringify(situation)
  const [answer, setAnswer] = useState<{ key: string; advice: QuickmatchAdvice } | null>(null)

  useEffect(() => {
    if (key === null) return undefined
    let active = true
    const wanted = JSON.parse(key) as Situation
    getQuickmatchAdvice(wanted.playerId, wanted.remaining, wanted.singleOut)
      // The entry must work without the backend.
      .catch(() => adviceFromTables(wanted))
      .then((advice) => {
        if (active) setAnswer({ key, advice })
      })
    return () => {
      active = false
    }
  }, [key])

  return answer !== null && answer.key === key ? answer.advice : null
}
