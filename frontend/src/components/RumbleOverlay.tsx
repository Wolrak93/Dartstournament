import { useEffect, useEffectEvent, useId, type ReactNode } from 'react'
import type { RumblePlayer } from '../api/types'
import './RumbleOverlay.css'

interface RumbleOverlayProps {
  title: string
  players: RumblePlayer[]
  /** Player ID → URL */
  photos: Map<number, string>
  variant: 'out' | 'winner'
  /** Buttons below the players */
  children: ReactNode
  /** Closes the overlay by itself, so that it cannot cover the game for good. */
  onTimeout?: () => void
}

const VISIBLE_MS = 6000

/** Large announcement of the players who are out, or of the winner. */
export default function RumbleOverlay({
  title,
  players,
  photos,
  variant,
  children,
  onTimeout,
}: RumbleOverlayProps) {
  const titleId = useId()
  const handleTimeout = useEffectEvent(() => onTimeout?.())

  useEffect(() => {
    const timer = setTimeout(() => handleTimeout(), VISIBLE_MS)
    return () => clearTimeout(timer)
  }, [])

  return (
    <div
      className={`rumble-overlay rumble-overlay--${variant}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
    >
      <h2 id={titleId}>{title}</h2>
      <ul>
        {players.map((player) => {
          const photo = photos.get(player.player_id)
          return (
            <li key={player.player_id}>
              {photo !== undefined && <img src={photo} alt={player.name} />}
              {/* The title already names the winner. */}
              {variant === 'out' && <span>{player.name}</span>}
            </li>
          )
        })}
      </ul>
      <div className="rumble-overlay-actions">{children}</div>
    </div>
  )
}
