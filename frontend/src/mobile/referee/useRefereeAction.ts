import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ApiError } from '../../api/ApiError'
import { errorText as describeError } from '../errorText'

/** The part of a game state that shows whether an action has been saved. */
interface Progress {
  total_visits: number
  status: string
}

interface ActionError {
  text: string
  /** Set if the answer got lost: the state in which the action was sent. */
  sentIn: Progress | null
}

/** Whether the action may have been carried out nevertheless. */
const isAnswerMissing = (err: unknown) =>
  err instanceof TypeError || (err instanceof ApiError && err.code === 'no_answer')

const hasProgressed = (before: Progress, after: Progress) =>
  after.total_visits !== before.total_visits || after.status !== before.status

/** Runs the actions of a referee, one at a time, and recognises lost answers. */
export function useRefereeAction<S extends Progress>(state: S | null, load: () => Promise<S>) {
  const navigate = useNavigate()
  const [error, setError] = useState<ActionError | null>(null)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)

  const showError = (err: unknown) =>
    setError({ text: describeError(err), sentIn: isAnswerMissing(err) ? state : null })

  /** Returns the new state, or null if the action failed. */
  const run = async (action: () => Promise<void>): Promise<S | null> => {
    if (busyRef.current) return null
    busyRef.current = true
    setBusy(true)
    setError(null)
    try {
      await action()
      return await load()
    } catch (err) {
      const next = await load().catch(() => null)
      // The answer got lost, but the server has saved the action.
      if (
        isAnswerMissing(err) &&
        state !== null &&
        next !== null &&
        hasProgressed(state, next)
      ) {
        return next
      }
      showError(err)
      return null
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  /** Gives the role back and returns to the list of games. */
  const leave = async (release: () => Promise<void>): Promise<void> => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    try {
      await release()
      navigate('/mobile/spiele')
    } catch (err) {
      showError(err)
      busyRef.current = false
      setBusy(false)
      load().catch(() => undefined)
    }
  }

  // Once the game has moved on, "try again" would lead to a second entry.
  const isOutdated =
    error !== null &&
    error.sentIn !== null &&
    state !== null &&
    hasProgressed(error.sentIn, state)

  return { busy, errorText: error !== null && !isOutdated ? error.text : null, run, leave }
}
