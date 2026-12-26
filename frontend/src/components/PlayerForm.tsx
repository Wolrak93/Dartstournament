import { useEffect, useId, useState, type FormEvent } from 'react'
import {
  API_BASE,
  createPlayer,
  playerPhotoUrl,
  updatePlayer,
  uploadPlayerMusic,
  uploadPlayerPhoto,
} from '../api/client'
import type { Player, PlayerInput } from '../api/types'
import './PlayerForm.css'

const MAX_TITLES = 99

interface Props {
  /** null for a new player */
  player: Player | null
  onSaved: (player: Player) => void
  onClose: () => void
}

/** Local address of a chosen file, so it can be seen and heard before it is saved. */
function useObjectUrl(file: File | null): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (file === null) return undefined
    const created = URL.createObjectURL(file)
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the address must be released again
    setUrl(created)
    return () => {
      URL.revokeObjectURL(created)
      setUrl(null)
    }
  }, [file])
  return url
}

export default function PlayerForm({ player, onSaved, onClose }: Props) {
  const titleId = useId()
  // The player as stored on the server; also set once a new one has been created.
  const [stored, setStored] = useState(player)
  const [name, setName] = useState(player?.name ?? '')
  const [nickname, setNickname] = useState(player?.nickname ?? '')
  const [titles, setTitles] = useState(player?.championship_count ?? 0)
  const [funFact, setFunFact] = useState(player?.fun_fact ?? '')
  const [bestPerformance, setBestPerformance] = useState(player?.best_performance ?? '')
  const [pin, setPin] = useState('')
  const [photo, setPhoto] = useState<File | null>(null)
  const [music, setMusic] = useState<File | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)

  const newPhotoUrl = useObjectUrl(photo)
  const newMusicUrl = useObjectUrl(music)
  const photoUrl = newPhotoUrl ?? (stored?.photo_path ? playerPhotoUrl(stored.photo_path) : null)
  const musicUrl =
    newMusicUrl ?? (stored?.music_path ? `${API_BASE}/music/${stored.music_path}` : null)

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isSaving) onClose()
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [onClose, isSaving])

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (pin !== '' && pin.length !== 4) {
      setError('Die PIN braucht genau 4 Ziffern.')
      return
    }
    const input: PlayerInput = {
      name,
      nickname,
      championship_count: titles,
      fun_fact: funFact,
      best_performance: bestPerformance,
      ...(pin !== '' && { pin }),
    }
    const keep = (saved: Player) => {
      setStored(saved)
      onSaved(saved)
    }
    setError(null)
    setIsSaving(true)
    try {
      // Stored step by step: after a refused file, only the rest is sent again.
      const saved = await (stored === null ? createPlayer(input) : updatePlayer(stored.id, input))
      keep(saved)
      if (photo !== null) {
        keep(await uploadPlayerPhoto(saved.id, photo))
        setPhoto(null)
      }
      if (music !== null) keep(await uploadPlayerMusic(saved.id, music))
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Speichern fehlgeschlagen')
      setIsSaving(false)
    }
  }

  return (
    <div className="admin-overlay">
      <form
        className="admin-dialog player-form"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onSubmit={handleSubmit}
      >
        <h2 id={titleId}>{player === null ? 'Neuer Spieler' : `${player.name} bearbeiten`}</h2>

        <div className="player-form__columns">
          <div className="player-form__photo">
            {photoUrl !== null ? (
              <img src={photoUrl} alt="Vorschau des Fotos" />
            ) : (
              <span className="player-form__no-photo">Kein Foto</span>
            )}
            <label className="admin-field">
              <span>Foto (JPEG, PNG, WebP)</span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(event) => setPhoto(event.target.files?.[0] ?? null)}
              />
            </label>
          </div>

          <div className="player-form__fields">
            <label className="admin-field">
              <span>Name</span>
              <input
                value={name}
                maxLength={100}
                required
                autoFocus={player === null}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <label className="admin-field">
              <span>Spitzname</span>
              <input
                value={nickname}
                maxLength={50}
                onChange={(event) => setNickname(event.target.value)}
              />
            </label>
            <div className="admin-field" role="group" aria-label="Gewonnene Turniere">
              <span>Gewonnene Turniere</span>
              <div className="player-form__titles">
                <button
                  type="button"
                  className="admin-btn admin-btn--quiet"
                  aria-label="Ein Titel weniger"
                  disabled={titles === 0}
                  onClick={() => setTitles((count) => count - 1)}
                >
                  −
                </button>
                <output>{titles}</output>
                <button
                  type="button"
                  className="admin-btn admin-btn--quiet"
                  aria-label="Ein Titel mehr"
                  disabled={titles === MAX_TITLES}
                  onClick={() => setTitles((count) => count + 1)}
                >
                  +
                </button>
              </div>
              <small>Zählt fürs Handicap in Spielen, die ab jetzt angelegt werden.</small>
            </div>
          </div>
        </div>

        <label className="admin-field">
          <span>Fun Fact</span>
          <textarea
            value={funFact}
            maxLength={200}
            rows={2}
            onChange={(event) => setFunFact(event.target.value)}
          />
        </label>
        <label className="admin-field">
          <span>Best Performance</span>
          <textarea
            value={bestPerformance}
            maxLength={200}
            rows={2}
            onChange={(event) => setBestPerformance(event.target.value)}
          />
        </label>
        <label className="admin-field">
          <span>Einlaufmusik (MP3, M4A, WAV)</span>
          <input
            type="file"
            accept=".mp3,.m4a,.wav"
            onChange={(event) => setMusic(event.target.files?.[0] ?? null)}
          />
        </label>
        {musicUrl !== null && (
          <audio controls preload="none" src={musicUrl} aria-label="Einlaufmusik anhören" />
        )}
        <label className="admin-field">
          <span>PIN fürs Handy (4 Ziffern)</span>
          <input
            type="text"
            inputMode="numeric"
            autoComplete="off"
            maxLength={4}
            value={pin}
            placeholder={stored?.has_pin ? 'Gesetzt – leer lassen, um sie zu behalten' : 'Noch keine'}
            onChange={(event) => setPin(event.target.value.replace(/\D/g, ''))}
          />
        </label>

        {error !== null && (
          <p className="admin-error" role="alert">
            {error}
          </p>
        )}
        <div className="admin-dialog__actions">
          <button
            type="button"
            className="admin-btn admin-btn--quiet"
            disabled={isSaving}
            onClick={onClose}
          >
            Abbrechen
          </button>
          <button type="submit" className="admin-btn" disabled={isSaving || name.trim() === ''}>
            {isSaving ? 'Speichere...' : 'Speichern'}
          </button>
        </div>
      </form>
    </div>
  )
}
