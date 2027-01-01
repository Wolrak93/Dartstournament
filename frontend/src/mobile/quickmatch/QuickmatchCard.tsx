import { claimQuickmatch } from '../../api/client'
import type { LiveQuickmatch } from '../../api/types'
import { getStoredPlayerId } from '../mobileAuth'
import RefereeLine from '../RefereeLine'
import { currentName, legsText, winnerText } from './texts'

const describe = (match: LiveQuickmatch): string => {
  if (match.status === 'versus') return 'Gleich geht es los …'
  if (match.status === 'leg_done') return `${currentName(match)} beginnt das nächste Leg`
  return match.status === 'finished' ? winnerText(match) : `${currentName(match)} am Wurf`
}

/** The running quickmatch in the list of games. Everybody may take the entry over. */
export default function QuickmatchCard({
  match,
  onOutdated,
}: {
  match: LiveQuickmatch
  onOutdated: () => void
}) {
  const legs = legsText(match)
  const renderSide = (index: 0 | 1) => (
    <div className="live-card-team">
      <span className="live-card-name">{match.sides[index].name}</span>
      <span className="live-card-score">{match.remaining[index]}</span>
    </div>
  )
  return (
    <div className="live-card">
      <p className="live-card-round">Quickmatch</p>
      <div className="live-card-teams">
        {renderSide(0)}
        <span className="live-card-vs">vs</span>
        {renderSide(1)}
      </div>
      {legs !== null && <p className="live-card-legs">{legs}</p>}
      <p className="live-card-throw">{describe(match)}</p>
      <RefereeLine
        label="Eingabe am Handy"
        claimText="Eingabe übernehmen"
        refereeId={match.controller_id}
        refereeName={match.controller_name}
        canReferee={match.controller_id !== getStoredPlayerId()}
        entryPath="/mobile/quickmatch"
        onClaim={claimQuickmatch}
        onOutdated={onOutdated}
      />
    </div>
  )
}
