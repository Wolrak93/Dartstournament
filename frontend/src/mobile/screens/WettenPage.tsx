import { useState } from 'react'
import { getMobileBetting, placeBet, withdrawBet } from '../../api/client'
import type { MobileBettingResponse } from '../../api/types'
import BettingLeaderboard from '../../components/BettingLeaderboard'
import { formatMoney } from '../../utils/money'
import BetCard, { type BetDraft } from '../betting/BetCard'
import MyBets from '../betting/MyBets'
import RunningMatchCard from '../betting/RunningMatchCard'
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
  const [draft, setDraft] = useState<BetDraft | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const running = data.matches.filter((match) => !match.is_open && match.winner_side === null)
  const open = data.matches.filter((match) => match.is_open)
  const missed = data.matches.find((match) => match.match_id === draft?.matchId && !match.is_open)

  const changeDraft = (next: BetDraft | null) => {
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
      {missed !== undefined && (
        <p className="bet-missed" role="status">
          {`Zu spät: Die Wetten für ${missed.team1_name} – ${missed.team2_name} sind geschlossen.`}
        </p>
      )}
      {running.length > 0 && (
        <section aria-label="Laufende Matches" className="bet-list">
          {running.map((match) => (
            <RunningMatchCard key={match.match_id} match={match} ownId={data.player_id} />
          ))}
        </section>
      )}
      <section aria-label="Offene Matches" className="bet-list">
        {open.length === 0 && (
          <p className="mobile-hint">Gerade gibt es kein Match, auf das du wetten kannst.</p>
        )}
        {open.map((match) => (
          <BetCard
            key={match.match_id}
            match={match}
            isOwnMatch={[...match.team1_ids, ...match.team2_ids].includes(data.player_id)}
            bet={data.my_bets.find((bet) => bet.match_id === match.match_id)}
            draft={draft?.matchId === match.match_id ? draft : null}
            available={data.available}
            busy={busy}
            error={error}
            onDraftChange={changeDraft}
            onPlace={({ matchId, side, amount }) =>
              void submit(placeBet(matchId, side, Number(amount)))
            }
            onWithdraw={(matchId) => void submit(withdrawBet(matchId))}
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
