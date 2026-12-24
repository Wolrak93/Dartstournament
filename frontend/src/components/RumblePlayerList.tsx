import type { RumblePlayer, RumbleState } from '../api/types'
import './RumblePlayerList.css'

interface RumblePlayerListProps {
  state: RumbleState
  /** Player ID → URL */
  photos?: Map<number, string>
  /** Score of the darts that the current player has thrown, but nobody has confirmed. */
  pendingTotal?: number
}

function remainingText(remaining: number, pendingTotal: number): string {
  const left = remaining - pendingTotal
  return left < 0 ? 'Überworfen' : `Rest ${left}`
}

function PlayerName({ player, photos }: { player: RumblePlayer; photos?: Map<number, string> }) {
  const photo = photos?.get(player.player_id)
  return (
    <>
      {photo !== undefined && <img className="rumble-photo" src={photo} alt="" />}
      {/* Keeps the names aligned if only some players have a photo. */}
      {photo === undefined && photos !== undefined && <span className="rumble-photo" />}
      <span className="rumble-name">{player.name}</span>
    </>
  )
}

/** Live status of all players: those still in by the order of play, then who is out. */
export default function RumblePlayerList({
  state,
  photos,
  pendingTotal = 0,
}: RumblePlayerListProps) {
  const stillIn = state.players.filter((player) => player.out_position === null)
  const out = state.players
    .filter((player) => player.out_position !== null)
    .sort((a, b) => (b.out_position ?? 0) - (a.out_position ?? 0))

  return (
    <div className="rumble-list">
      <ol className="rumble-players" aria-label="Im Spiel">
        {stillIn.map((player) => {
          const isCurrent = player.player_id === state.current_player_id
          const isFinishing = player.remaining !== null
          return (
            <li
              key={player.player_id}
              className={`rumble-player${isCurrent ? ' rumble-player--current' : ''}`}
              aria-current={isCurrent ? 'true' : undefined}
            >
              <PlayerName player={player} photos={photos} />
              {state.status !== 'finished' && (
                <>
                  <span className={`rumble-mode${isFinishing ? ' rumble-mode--finish' : ''}`}>
                    {isFinishing ? 'FINISH' : 'SETUP'}
                  </span>
                  <span className="rumble-score">
                    {player.remaining !== null
                      ? remainingText(player.remaining, isCurrent ? pendingTotal : 0)
                      : `braucht ${state.hurdle + 1}+`}
                  </span>
                  <span className="rumble-note">
                    {isFinishing &&
                      `noch ${player.visits_left} ${player.visits_left === 1 ? 'Aufnahme' : 'Aufnahmen'}`}
                    {player.is_safe && <span className="rumble-safe">SAFE</span>}
                  </span>
                </>
              )}
            </li>
          )
        })}
      </ol>
      {out.length > 0 && (
        <div className="rumble-out">
          <span className="rumble-out-label">Raus</span>
          <ol aria-label="Raus">
            {out.map((player) => (
              <li key={player.player_id}>
                <PlayerName player={player} photos={photos} />
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  )
}
