import { useState } from 'react'
import {
  getMobileBetting,
  placeBet,
  placeRumbleBet,
  withdrawBet,
  withdrawRumbleBet,
} from '../../api/client'
import type { MobileBettingResponse } from '../../api/types'
import BettingLeaderboard from '../../components/BettingLeaderboard'
import { formatMoney } from '../../utils/money'
import BetCard, { type BetDraft } from '../betting/BetCard'
import MyBets from '../betting/MyBets'
import RumbleBetCard, { type RumbleBetDraft } from '../betting/RumbleBetCard'
import RunningMatchCard from '../betting/RunningMatchCard'
import RunningRumbleCard from '../betting/RunningRumbleCard'
import TournamentData from '../TournamentData'
import './WettenPage.css'

type Tab = 'bets' | 'mine' | 'ranking'

const TABS: { id: Tab; label: string }[] = [
  { id: 'bets', label: 'Wetten' },
  { id: 'mine', label: 'Meine' },
  { id: 'ranking', label: 'Rangliste' },
]

interface BettingViewProps {
  data: MobileBettingResponse
  reload: () => void
}

function MatchList({ data, reload }: BettingViewProps) {
  // Only one card is expanded at a time. The draft lives here, so that live updates
  // of the match list do not discard it.
  const [draft, setDraft] = useState<BetDraft | RumbleBetDraft | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const running = data.matches.filter((match) => !match.is_open && match.winner_side === null)
  const open = data.matches.filter((match) => match.is_open)
  const { rumble } = data
  const openRumble = rumble?.is_open ? rumble : null
  const runningRumble = rumble && !rumble.is_open && rumble.winner_id === null ? rumble : null

  const matchDraft = draft !== null && 'matchId' in draft ? draft : null
  const rumbleDraft = draft !== null && 'rumbleId' in draft ? draft : null
  const missedMatch = data.matches.find(
    (match) => match.match_id === matchDraft?.matchId && !match.is_open,
  )
  let missed: string | null = null
  if (missedMatch) missed = `${missedMatch.team1_name} – ${missedMatch.team2_name}`
  if (rumbleDraft !== null && rumble && !rumble.is_open) missed = 'den Rumble'

  const changeDraft = (next: BetDraft | RumbleBetDraft | null) => {
    setError(null)
    setDraft(next)
  }

  const submit = async (action: Promise<void>) => {
    setBusy(true)
    setError(null)
    try {
      await action
      setDraft(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Das hat nicht geklappt.')
    } finally {
      setBusy(false)
      reload()
    }
  }

  return (
    <>
      {missed !== null && (
        <p className="bet-missed" role="status">
          {`Zu spät: Die Wetten für ${missed} sind geschlossen.`}
        </p>
      )}
      {(running.length > 0 || runningRumble !== null) && (
        <section aria-label="Laufende Matches" className="bet-list">
          {runningRumble !== null && (
            <RunningRumbleCard rumble={runningRumble} ownId={data.player_id} />
          )}
          {running.map((match) => (
            <RunningMatchCard key={match.match_id} match={match} ownId={data.player_id} />
          ))}
        </section>
      )}
      <section aria-label="Offene Matches" className="bet-list">
        {open.length === 0 && openRumble === null && (
          <p className="mobile-hint">Gerade gibt es kein Match, auf das du wetten kannst.</p>
        )}
        {openRumble !== null && (
          <RumbleBetCard
            rumble={openRumble}
            ownId={data.player_id}
            bet={data.my_rumble_bet}
            draft={rumbleDraft}
            available={data.available}
            busy={busy}
            error={error}
            onDraftChange={changeDraft}
            onPlace={(amount) => {
              if (rumbleDraft === null) return
              void submit(placeRumbleBet(openRumble.rumble_id, rumbleDraft.pickId, amount))
            }}
            onWithdraw={() => void submit(withdrawRumbleBet(openRumble.rumble_id))}
          />
        )}
        {open.map((match) => (
          <BetCard
            key={match.match_id}
            match={match}
            isOwnMatch={[...match.team1_ids, ...match.team2_ids].includes(data.player_id)}
            bet={data.my_bets.find((bet) => bet.match_id === match.match_id)}
            draft={matchDraft?.matchId === match.match_id ? matchDraft : null}
            available={data.available}
            busy={busy}
            error={error}
            onDraftChange={changeDraft}
            onPlace={(amount) => {
              if (matchDraft === null) return
              void submit(placeBet(match.match_id, matchDraft.side, amount))
            }}
            onWithdraw={() => void submit(withdrawBet(match.match_id))}
          />
        ))}
      </section>
    </>
  )
}

function BettingView({ data, reload }: BettingViewProps) {
  const [tab, setTab] = useState<Tab>('bets')

  return (
    <>
      <div className="betting-head">
        <p className="betting-balance">
          Verfügbar <strong>{formatMoney(data.available)}</strong>
        </p>
        <div className="betting-tabs" role="tablist">
          {TABS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              role="tab"
              id={`betting-tab-${id}`}
              aria-selected={tab === id}
              aria-controls="betting-panel"
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div
        className="mobile-page"
        role="tabpanel"
        id="betting-panel"
        aria-labelledby={`betting-tab-${tab}`}
      >
        {tab === 'bets' && <MatchList data={data} reload={reload} />}
        {tab === 'mine' && <MyBets data={data} />}
        {tab === 'ranking' && (
          <>
            <BettingLeaderboard entries={data.leaderboard} ownId={data.player_id} />
            <p className="bet-note">
              Offene Einsätze zählen mit, bis das Match entschieden ist.
            </p>
          </>
        )}
      </div>
    </>
  )
}

export default function WettenPage() {
  return (
    <TournamentData load={getMobileBetting} errorText="Wetten konnten nicht geladen werden.">
      {(data, reload) => <BettingView data={data} reload={reload} />}
    </TournamentData>
  )
}
