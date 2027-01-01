import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { lockAdmin } from '../admin/adminAuth'
import ChangePinDialog from '../admin/ChangePinDialog'
import {
  activateTournament,
  cloneTournament,
  deleteTournament,
  getTournaments,
} from '../api/client'
import type { Tournament, TournamentStatus } from '../api/types'
import RenameTournamentDialog from '../components/RenameTournamentDialog'
import { useTournament } from '../contexts/TournamentContext'
import { replay } from '../quickmatch/engine'
import { loadMatch } from '../quickmatch/storage'
import { defaultTournamentName, formatDate } from '../utils/tournamentName'
import './HomeScreen.css'

function statusLabel(status: TournamentStatus): string {
  switch (status) {
    case 'pending':
      return 'Ausstehend'
    case 'vorrunde':
      return 'Vorrunde'
    case 'ko':
      return 'KO-Runde'
    case 'finished':
      return 'Abgeschlossen'
  }
}

function targetRoute(status: TournamentStatus): string {
  switch (status) {
    case 'pending':
      return '/setup'
    case 'vorrunde':
      return '/standings'
    case 'ko':
      return '/bracket'
    case 'finished':
      return '/standings'
  }
}

function hasRunningQuickmatch(): boolean {
  const match = loadMatch()
  return match !== null && replay(match).winner === null
}

export default function HomeScreen() {
  const navigate = useNavigate()
  const { tournamentId, setTournamentId } = useTournament()

  const [tournaments, setTournaments] = useState<Tournament[]>([])
  const [loadError, setLoadError] = useState<string | null>(null)
  const [cloningId, setCloningId] = useState<number | null>(null)
  const [deletingId, setDeletingId] = useState<number | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null)
  const [renaming, setRenaming] = useState<Tournament | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [isChangingPin, setIsChangingPin] = useState(false)
  const [canContinueQuickmatch] = useState(hasRunningQuickmatch)

  useEffect(() => {
    getTournaments()
      .then(setTournaments)
      .catch((err: Error) => setLoadError(err.message))
  }, [])

  const handleResume = async (tournament: Tournament) => {
    setActionError(null)
    try {
      await activateTournament(tournament.id)
      setTournamentId(tournament.id)
      navigate(targetRoute(tournament.status))
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Fortsetzen fehlgeschlagen')
    }
  }

  const handleClone = async (tournament: Tournament) => {
    setCloningId(tournament.id)
    setActionError(null)
    try {
      const newTournament = await cloneTournament(tournament.id)
      setTournamentId(newTournament.id)
      navigate(targetRoute(newTournament.status))
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Klonen fehlgeschlagen')
    } finally {
      setCloningId(null)
    }
  }

  const handleRenamed = (renamed: Tournament) =>
    setTournaments((prev) => prev.map((t) => (t.id === renamed.id ? renamed : t)))

  const handleDeleteConfirm = async () => {
    if (confirmDeleteId === null) return
    setDeletingId(confirmDeleteId)
    setConfirmDeleteId(null)
    setActionError(null)
    try {
      await deleteTournament(confirmDeleteId)
      setTournaments((prev) => prev.filter((t) => t.id !== confirmDeleteId))
      if (confirmDeleteId === tournamentId) setTournamentId(null)
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Löschen fehlgeschlagen')
    } finally {
      setDeletingId(null)
    }
  }

  const tournamentToDelete = tournaments.find((t) => t.id === confirmDeleteId)

  return (
    <main className="home-screen">
      <div className="home-admin">
        <button type="button" onClick={() => setIsChangingPin(true)}>
          PIN ändern
        </button>
        <button type="button" onClick={lockAdmin}>
          Sperren
        </button>
      </div>

      <h1 className="home-title">Backsberger Open</h1>

      <button
        type="button"
        className="home-new-btn"
        onClick={() => navigate('/setup')}
      >
        + Neues Turnier erstellen
      </button>
      <button type="button" className="home-players-btn" onClick={() => navigate('/quickmatch')}>
        Quickmatch
      </button>
      {canContinueQuickmatch && (
        <button
          type="button"
          className="home-players-btn"
          onClick={() => navigate('/quickmatch/play')}
        >
          Quickmatch fortsetzen
        </button>
      )}
      <button type="button" className="home-players-btn" onClick={() => navigate('/players')}>
        Spieler verwalten
      </button>
      <button type="button" className="home-players-btn" onClick={() => navigate('/cameras')}>
        Kameras
      </button>

      {loadError && (
        <p className="home-error" role="alert">
          Turniere konnten nicht geladen werden: {loadError}
        </p>
      )}

      {actionError && (
        <p className="home-error" role="alert">
          {actionError}
        </p>
      )}

      {!loadError && tournaments.length === 0 && (
        <p className="home-empty">Noch keine Turniere vorhanden.</p>
      )}

      {tournaments.length > 0 && (
        <section className="home-list">
          <h2 className="home-section-title">Bisherige Turniere</h2>
          <ul className="tournament-list">
            {tournaments.map((t) => (
              <li key={t.id} className="tournament-card">
                <div className="tournament-card__info">
                  <div className="tournament-card__title">
                    <span className="tournament-card__name">
                      {t.name ?? defaultTournamentName(t)}
                    </span>
                    <button
                      type="button"
                      className="tournament-card__rename"
                      aria-label={`${t.name ?? defaultTournamentName(t)} umbenennen`}
                      title="Umbenennen"
                      onClick={() => setRenaming(t)}
                    >
                      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                        <path
                          d="M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19l-4 1z"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </button>
                  </div>
                  <span className="tournament-card__meta">
                    {t.player_count} Spieler &middot; {t.mode === 'swiss' ? 'Swiss' : 'Feste Auslosung'}
                    &middot; {formatDate(t.created_at)}
                  </span>
                </div>
                <div className="tournament-card__right">
                  <span className={`status-badge status-badge--${t.status}`}>
                    {statusLabel(t.status)}
                  </span>
                  <div className="tournament-card__actions">
                    <button
                      type="button"
                      className="card-btn card-btn--primary"
                      onClick={() => handleResume(t)}
                    >
                      Fortsetzen
                    </button>
                    <button
                      type="button"
                      className="card-btn card-btn--secondary"
                      disabled={cloningId === t.id}
                      onClick={() => handleClone(t)}
                    >
                      {cloningId === t.id ? 'Klone...' : 'Klonen'}
                    </button>
                    <button
                      type="button"
                      className="card-btn card-btn--danger"
                      disabled={deletingId === t.id}
                      onClick={() => setConfirmDeleteId(t.id)}
                    >
                      {deletingId === t.id ? 'Lösche...' : 'Löschen'}
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {renaming !== null && (
        <RenameTournamentDialog
          tournament={renaming}
          onRenamed={handleRenamed}
          onClose={() => setRenaming(null)}
        />
      )}

      {isChangingPin && <ChangePinDialog onClose={() => setIsChangingPin(false)} />}

      {confirmDeleteId !== null && (
        <div className="delete-modal-overlay" onClick={() => setConfirmDeleteId(null)}>
          <div className="delete-modal" onClick={(e) => e.stopPropagation()}>
            <h2 className="delete-modal__title">Turnier löschen?</h2>
            <p className="delete-modal__body">
              Soll das Turnier{' '}
              <strong>
                {tournamentToDelete?.name ?? `vom ${tournamentToDelete ? formatDate(tournamentToDelete.created_at) : ''}`}
              </strong>{' '}
              wirklich unwiderruflich gelöscht werden?
              <br />
              Alle Spiele, Ergebnisse und Ereignisse gehen verloren.
            </p>
            <div className="delete-modal__actions">
              <button
                type="button"
                className="card-btn card-btn--secondary"
                onClick={() => setConfirmDeleteId(null)}
              >
                Abbrechen
              </button>
              <button
                type="button"
                className="card-btn card-btn--danger"
                onClick={handleDeleteConfirm}
              >
                Ja, löschen
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  )
}
