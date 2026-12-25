import { useEffect, useId, useState, type FormEvent } from 'react'
import '../admin/admin.css'
import { renameTournament } from '../api/client'
import type { Tournament } from '../api/types'
import { defaultTournamentName, MAX_TOURNAMENT_NAME } from '../utils/tournamentName'

interface Props {
  tournament: Tournament
  onRenamed: (tournament: Tournament) => void
  onClose: () => void
}

export default function RenameTournamentDialog({ tournament, onRenamed, onClose }: Props) {
  const titleId = useId()
  const [name, setName] = useState(tournament.name ?? '')
  const [error, setError] = useState<string | null>(null)
  const [isSending, setIsSending] = useState(false)

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [onClose])

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    setIsSending(true)
    try {
      onRenamed(await renameTournament(tournament.id, name))
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Umbenennen fehlgeschlagen')
      setIsSending(false)
    }
  }

  return (
    <div className="admin-overlay">
      <form
        className="admin-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onSubmit={handleSubmit}
      >
        <h2 id={titleId}>Turnier umbenennen</h2>
        <label className="admin-field">
          Name
          <input
            type="text"
            value={name}
            maxLength={MAX_TOURNAMENT_NAME}
            placeholder={defaultTournamentName(tournament)}
            autoComplete="off"
            autoFocus
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        {error !== null && (
          <p className="admin-error" role="alert">
            {error}
          </p>
        )}
        <div className="admin-dialog__actions">
          <button type="button" className="admin-btn admin-btn--quiet" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="admin-btn" disabled={isSending}>
            Speichern
          </button>
        </div>
      </form>
    </div>
  )
}
