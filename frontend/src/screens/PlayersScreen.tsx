import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { getPlayers, playerPhotoUrl } from '../api/client'
import type { Player } from '../api/types'
import PlayerForm from '../components/PlayerForm'
import './PlayersScreen.css'

export default function PlayersScreen() {
  const navigate = useNavigate()
  const [players, setPlayers] = useState<Player[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  // null: no form; 'new': form for a new player
  const [edited, setEdited] = useState<Player | 'new' | null>(null)

  useEffect(() => {
    getPlayers()
      .then((all) => setPlayers(all.filter((player) => !player.is_spectator)))
      .catch((err: Error) => setLoadError(err.message))
  }, [])

  // Also called if only a part was saved, e.g. everything except the photo.
  const handleSaved = (saved: Player) => {
    setPlayers((prev) =>
      [...(prev ?? []).filter((player) => player.id !== saved.id), saved].sort((a, b) =>
        a.name.localeCompare(b.name, 'de'),
      ),
    )
  }

  return (
    <main className="players-screen">
      <button type="button" className="players-back" onClick={() => navigate('/')}>
        ← Zurück zur Übersicht
      </button>
      <header className="players-header">
        <h1>Spieler</h1>
        <button type="button" className="admin-btn" onClick={() => setEdited('new')}>
          + Neuer Spieler
        </button>
      </header>

      {loadError !== null && (
        <p className="admin-error" role="alert">
          Spieler konnten nicht geladen werden: {loadError}
        </p>
      )}
      {players?.length === 0 && <p className="players-empty">Noch keine Spieler vorhanden.</p>}

      <ul className="players-list">
        {players?.map((player) => (
          <li key={player.id} className="players-card">
            {player.photo_path !== null ? (
              <img src={playerPhotoUrl(player.photo_path)} alt="" />
            ) : (
              <span className="players-card__no-photo" />
            )}
            <div className="players-card__text">
              <strong>{player.name}</strong>
              {player.nickname !== null && <em>{`„${player.nickname}“`}</em>}
              <span>{player.championship_count} Titel</span>
            </div>
            <button
              type="button"
              className="admin-btn admin-btn--quiet"
              aria-label={`${player.name} bearbeiten`}
              onClick={() => setEdited(player)}
            >
              Bearbeiten
            </button>
          </li>
        ))}
      </ul>

      {edited !== null && (
        <PlayerForm
          player={edited === 'new' ? null : edited}
          onSaved={handleSaved}
          onClose={() => setEdited(null)}
        />
      )}
    </main>
  )
}
