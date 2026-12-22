import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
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
  children: (data: T) => ReactNode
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
  const latestRequest = useRef(0)

  const reload = useCallback(() => {
    latestRequest.current += 1
    const request = latestRequest.current
    load()
      .then((response) => {
        if (request !== latestRequest.current) return
        setData(response)
        setFailed(false)
      })
      .catch(() => {
        if (request === latestRequest.current) setFailed(true)
      })
  }, [load])

  useEffect(() => {
    reload()
  }, [reload])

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
      {data !== null && (data.tournament_id !== null || showWithoutTournament) && children(data)}
    </div>
  )
}
