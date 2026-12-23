import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useWebSocket } from '../hooks/useWebSocket'
import './TournamentData.css'

// Separate component, so that a connection is only opened for an existing tournament.
function TournamentUpdates({
  tournamentId,
  onUpdate,
}: {
  tournamentId: number
  onUpdate: () => void
}) {
  const { lastEvent } = useWebSocket('tournament', tournamentId)

  // Every event type counts: e.g. a finished KO match sends standings_update.
  useEffect(() => {
    if (lastEvent !== null) onUpdate()
  }, [lastEvent, onUpdate])

  return null
}

interface TournamentDataProps<T> {
  /** Must be a stable reference, otherwise the data is loaded on every render. */
  load: () => Promise<T>
  errorText: string
  /** Render the children even if there is no tournament (default: only a hint). */
  showWithoutTournament?: boolean
  /** `reload` fetches the data again, e.g. after an own change. */
  children: (data: T, reload: () => void) => ReactNode
}

/**
 * Loads data of the active tournament, keeps it up to date via WebSocket and
 * renders the loading, error and "no tournament" states of a mobile page.
 */
export default function TournamentData<T extends { tournament_id: number | null }>({
  load,
  errorText,
  showWithoutTournament = false,
  children,
}: TournamentDataProps<T>) {
  const [data, setData] = useState<T | null>(null)
  const [failed, setFailed] = useState(false)
  const [reloadCount, setReloadCount] = useState(0)

  const reload = useCallback(() => setReloadCount((count) => count + 1), [])

  // A newer request cancels the previous one, so that only the latest answer counts.
  useEffect(() => {
    let cancelled = false
    load()
      .then((response) => {
        if (cancelled) return
        setData(response)
        setFailed(false)
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
    }
  }, [load, reloadCount])

  return (
    <div className="mobile-page">
      {failed && (
        <div className="mobile-error" role="alert">
          <p>{errorText}</p>
          <button type="button" onClick={reload}>
            Erneut versuchen
          </button>
        </div>
      )}
      {data === null && !failed && <p className="mobile-hint">Lädt…</p>}
      {data !== null && data.tournament_id === null && (
        <p className="mobile-hint">Zurzeit gibt es kein aktives Turnier.</p>
      )}
      {data !== null && data.tournament_id !== null && (
        <TournamentUpdates tournamentId={data.tournament_id} onUpdate={reload} />
      )}
      {data !== null && (data.tournament_id !== null || showWithoutTournament) &&
        children(data, reload)}
    </div>
  )
}
