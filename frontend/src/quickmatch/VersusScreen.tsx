import { useCallback, useEffect, useState, type MouseEvent } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { getPlayers, playerPhotoUrl } from '../api/client'
import type { Player } from '../api/types'
import type { Quickmatch, Side } from './engine'
import { liveState } from './live'
import { loadMatch } from './storage'
import { useQuickmatchHost } from './useQuickmatchHost'
import './versus.css'

const DURATION_MS = 4000

/** Presents both sides of the stored match, then opens the match screen. */
export default function VersusScreen() {
  const [match] = useState(loadMatch)
  if (match === null) return <Navigate to="/quickmatch" replace />
  return <Versus match={match} />
}

function Silhouette() {
  return (
    <svg className="qm-versus-figure" viewBox="0 0 120 120" aria-hidden="true" data-testid="silhouette">
      <circle cx="60" cy="42" r="24" />
      <path d="M12 120c0-30 20-46 48-46s48 16 48 46z" />
    </svg>
  )
}

function Robot() {
  return (
    <svg className="qm-versus-figure" viewBox="0 0 120 120" aria-hidden="true" data-testid="robot">
      <path d="M57 8h6v14h-6z" />
      <circle cx="60" cy="8" r="6" />
      <path
        fillRule="evenodd"
        d="M32 22h56a10 10 0 0 1 10 10v34a10 10 0 0 1-10 10H32a10 10 0 0 1-10-10V32a10 10 0 0 1 10-10z
           M44 36a8 8 0 1 0 0 16 8 8 0 1 0 0-16z M76 36a8 8 0 1 0 0 16 8 8 0 1 0 0-16z
           M42 60h36v6H42z"
      />
      <path d="M10 38h7v22h-7z M103 38h7v22h-7z M50 79h20v7H50z" />
      <path d="M22 120v-18a12 12 0 0 1 12-12h52a12 12 0 0 1 12 12v18z" />
    </svg>
  )
}

const refuse = () => null

function Versus({ match }: { match: Quickmatch }) {
  const { sides } = match.settings
  const navigate = useNavigate()
  // After "Revanche", the phone keeps the entry
  useQuickmatchHost(liveState(match, 'versus'), refuse)
  // null while loading, so that no silhouette flashes up before the photo
  const [players, setPlayers] = useState<Player[] | null>(null)

  const finish = useCallback(() => navigate('/quickmatch/play', { replace: true }), [navigate])

  useEffect(() => {
    getPlayers()
      .then(setPlayers)
      .catch(() => setPlayers([]))
  }, [])

  useEffect(() => {
    const timer = setTimeout(finish, DURATION_MS)
    return () => clearTimeout(timer)
  }, [finish])

  function handleSkip(event: MouseEvent) {
    // The second click of a double click on "Spiel starten" lands here as well.
    if (event.detail < 2) finish()
  }

  function renderSide(side: Side, position: 'left' | 'right') {
    const player =
      side.kind === 'human' ? players?.find(({ id }) => id === side.playerId) : undefined
    const subtitle =
      side.kind === 'computer'
        ? `Average ca. ${String(side.average)}`
        : player?.nickname && `„${player.nickname}“`

    let figure = null
    if (side.kind === 'computer') figure = <Robot />
    else if (player?.photo_path) {
      figure = (
        <img className="qm-versus-photo" src={playerPhotoUrl(player.photo_path)} alt={side.name} />
      )
    } else if (side.playerId === null || players !== null) figure = <Silhouette />

    return (
      <div
        role="group"
        aria-label={side.name}
        className={`qm-versus-side qm-versus-side--${position}`}
      >
        <div className="qm-versus-stage">{figure}</div>
        <div className="qm-versus-name">{side.name}</div>
        <div className="qm-versus-subtitle">{subtitle || '\u00A0'}</div>
      </div>
    )
  }

  return (
    <main className="qm-versus">
      <div className="qm-versus-half qm-versus-half--left" />
      <div className="qm-versus-half qm-versus-half--right" />
      <div className="qm-versus-line" />
      {renderSide(sides[0], 'left')}
      {renderSide(sides[1], 'right')}
      <div className="qm-versus-letters" aria-hidden="true">
        <span className="qm-versus-letter qm-versus-letter--v">V</span>
        <span className="qm-versus-letter qm-versus-letter--s">S</span>
      </div>
      <button
        type="button"
        className="qm-versus-skip"
        aria-label="Weiter zum Spiel"
        onClick={handleSkip}
      />
    </main>
  )
}
