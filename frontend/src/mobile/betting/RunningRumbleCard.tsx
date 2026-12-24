import type { BettingRumble } from '../../api/types'
import { formatOdds, formatStake } from '../../utils/money'

/** Rumble after the start: odds and all bets are public. */
export default function RunningRumbleCard({
  rumble,
  ownId,
}: {
  rumble: BettingRumble
  ownId: number
}) {
  const label = (playerId: number, name: string) => (playerId === ownId ? `${name} (du)` : name)
  const favouritesFirst = [...rumble.participants].sort((a, b) => (a.odds ?? 0) - (b.odds ?? 0))
  // Non-breaking spaces keep an amount on the same line as its name.
  const stakesOn = (pickId: number) =>
    rumble.stakes
      .filter((stake) => stake.pick_id === pickId)
      .map((stake) =>
        stake.is_system
          ? `🎁\u00a0${stake.amount}`
          : `${label(stake.player_id, stake.name)}\u00a0${stake.amount}`,
      )
      .join(' · ')

  return (
    <article className="bet-card bet-card--running">
      <div className="bet-card-top">
        <span>Rumble · geschlossen</span>
        <span className="bet-pot">{`Topf ${formatStake(rumble.pot)}`}</span>
      </div>
      <ul className="bet-rumble-odds">
        {favouritesFirst.map(({ player_id: playerId, name, odds }) => (
          <li key={playerId}>
            <span className="bet-side-name">{label(playerId, name)}</span>
            <span className="bet-rumble-value">{formatOdds(odds ?? 0)}</span>
            <small>{stakesOn(playerId)}</small>
          </li>
        ))}
      </ul>
      <p className="bet-note">🎁 = Einsatz vom System für die Spieler</p>
    </article>
  )
}
