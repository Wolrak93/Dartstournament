import type { RumbleState } from '../api/types'

/** One line about the Rumble for the overview pages. */
function summary(state: RumbleState): string {
  if (state.status === 'pending') return `${state.players.length} Spieler`
  if (state.winner_id !== null) {
    const winner = state.players.find((player) => player.player_id === state.winner_id)
    return `Rumble-Sieger: ${winner?.name ?? '—'}`
  }
  const stillIn = state.players.filter((player) => player.out_position === null).length
  return `${stillIn} noch dabei · Hürde ${state.hurdle}`
}

export default function RumbleCard({ state }: { state: RumbleState }) {
  return (
    <p className={`rumble-card${state.winner_id !== null ? ' rumble-card--finished' : ''}`}>
      {summary(state)}
    </p>
  )
}
