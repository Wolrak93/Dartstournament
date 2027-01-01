import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import {
  claimQuickmatch,
  releaseQuickmatch,
  sendQuickmatchAction,
  sendQuickmatchDarts,
} from '../../api/client'
import type { LiveQuickmatch, PendingDart, QuickmatchAction } from '../../api/types'
import { useCameraEntry } from '../../camera/useCameraEntry'
import { useAdvice } from '../../quickmatch/useAdvice'
import { currentCheckoutText, currentFinishText } from '../../utils/checkout'
import type { DartField } from '../../utils/dartFields'
import { errorText as describeError } from '../errorText'
import { getStoredPlayerId } from '../mobileAuth'
import DartPad, { type PendingScore } from '../referee/DartPad'
import { RefereeFooter, RefereeLoading } from '../referee/RefereeParts'
import { usePendingEntry } from '../referee/usePendingEntry'
import { useRefereeAction } from '../referee/useRefereeAction'
import { currentName, legsParts, legsText, winnerText } from './texts'
import { useLiveQuickmatch } from './useLiveQuickmatch'
import '../referee/RefereePage.css'
import './QuickmatchPage.css'

const NO_DARTS: PendingScore = { total: 0, count: 0 }

const GamesLink = () => (
  <Link to="/mobile/spiele" className="referee-link">
    Zu den Spielen
  </Link>
)

function Notice({ text, children }: { text: string; children?: ReactNode }) {
  return (
    <div className="referee-page">
      <div className="referee-step">
        <p className="referee-result">{text}</p>
        {children}
        <GamesLink />
      </div>
    </div>
  )
}

/** Somebody else has the entry. */
function Elsewhere({ match, onChanged }: { match: LiveQuickmatch; onChanged: () => void }) {
  const [error, setError] = useState<string | null>(null)
  const claim = async () => {
    try {
      await claimQuickmatch()
      setError(null)
    } catch (err) {
      setError(describeError(err))
    }
    onChanged()
  }
  return (
    <Notice
      text={`${match.controller_name ?? 'Der Hauptbildschirm'} hat gerade die Eingabe.`}
    >
      {error !== null && (
        <p className="referee-error" role="alert">
          {error}
        </p>
      )}
      <button type="button" className="referee-primary" onClick={() => void claim()}>
        Eingabe übernehmen
      </button>
    </Notice>
  )
}

/** Score of both sides, above the entry and while the computer throws. */
function Scores({ match, pending }: { match: LiveQuickmatch; pending: PendingScore }) {
  const legs = legsParts(match)
  const renderSide = (index: 0 | 1) => {
    const isActive = index === match.current
    const remaining = match.remaining[index]
    return (
      <div className={`referee-score${isActive ? ' referee-score--active' : ''}`}>
        <span className="referee-score-name">{match.sides[index].name}</span>
        <span className="referee-score-points">
          <span>{remaining}</span>
          {isActive && pending.count > 0 && <small>{`(${remaining - pending.total})`}</small>}
        </span>
      </div>
    )
  }
  return (
    <div className="referee-scores" role="group" aria-label="Spielstand">
      {renderSide(0)}
      {/* In between, as a line of its own would push the last buttons off a small phone */}
      {legs.length > 0 && (
        <div className="quickmatch-legs">
          {legs.map((text) => (
            <span key={text}>{text}</span>
          ))}
        </div>
      )}
      {renderSide(1)}
    </div>
  )
}

interface EntryProps {
  match: LiveQuickmatch
  load: () => Promise<LiveQuickmatch | null>
}

/** The entry of this phone. */
function Entry({ match, load }: EntryProps) {
  const { match: matchId, total_visits: totalVisits, status } = match
  const loadRunning = async () => {
    const next = await load()
    if (next === null) throw new Error('Es läuft kein Quickmatch mehr.')
    return next
  }
  const { busy, errorText, run, leave } = useRefereeAction(match, loadRunning)

  const send = useCallback(
    (visits: number, darts: PendingDart[]) => sendQuickmatchDarts(matchId, visits, darts),
    [matchId],
  )
  const sendDarts = usePendingEntry(send, totalVisits)
  // Darts typed before a reload are gone here, so the main screen must not show them either.
  useEffect(() => sendDarts([]), [sendDarts])

  const side = match.sides[match.current]
  const remaining = match.remaining[match.current]
  const isPlaying = status === 'playing'
  const isOwnEntry = isPlaying && side.kind === 'human'
  const camera = useCameraEntry(
    isOwnEntry ? { game: `quickmatch:${matchId}`, leg: match.leg, visit: totalVisits } : null,
  )
  const advice = useAdvice(
    isOwnEntry ? { playerId: side.player_id, remaining, singleOut: match.single_out } : null,
  )

  const act = (action: QuickmatchAction['action'], darts: QuickmatchAction['darts'] = []) =>
    void run(() =>
      sendQuickmatchAction({ match: matchId, total_visits: totalVisits, action, darts }),
    )
  const confirm = (darts: DartField[]) =>
    act(
      'visit',
      [0, 1, 2].map((index) => {
        const dart = darts.at(index)
        return { value: dart?.value ?? 0, band: dart?.band ?? 'miss' }
      }),
    )

  const renderTask = (pending: PendingScore) => {
    const checkout =
      advice &&
      currentCheckoutText({ ...advice, single_out_mode: match.single_out }, remaining, pending)
    const finish = advice && currentFinishText(advice, remaining, pending)
    return (
      <>
        <Scores match={match} pending={pending} />
        <p className="referee-throw">
          <strong>{`${side.name} wirft`}</strong>
          {match.single_out && ' · Single-Out'}
          {checkout !== null && ` · ${checkout}`}
        </p>
        {/* Always there, so that the buttons do not move */}
        <p className="referee-throw referee-finish">{finish ?? '\u00A0'}</p>
      </>
    )
  }

  const legs = legsText(match)
  return (
    <div className="referee-page">
      {errorText !== null && (
        <p className="referee-error" role="alert">
          {errorText}
        </p>
      )}

      {status === 'versus' && (
        <section className="referee-step">
          <p className="referee-result">{match.sides.map(({ name }) => name).join(' vs ')}</p>
          <p className="referee-question">Gleich geht es los …</p>
        </section>
      )}

      {isOwnEntry && (
        <DartPad
          key={`${matchId} ${totalVisits}`}
          busy={busy}
          camera={camera}
          canConfirm
          onDartsChange={(darts) =>
            sendDarts(darts.map(({ label, value }) => ({ label, value })))
          }
          onConfirm={confirm}
        >
          {renderTask}
        </DartPad>
      )}

      {isPlaying && !isOwnEntry && (
        <section className="referee-entry" aria-label="Computer">
          <Scores match={match} pending={NO_DARTS} />
          <p className="referee-throw">
            <strong>{`${side.name} wirft …`}</strong>
          </p>
          <ol className="referee-slots" aria-label="Darts des Computers">
            {[0, 1, 2].map((index) => (
              <li key={index}>{match.computer_darts.at(index) ?? '–'}</li>
            ))}
          </ol>
        </section>
      )}

      {status === 'leg_done' && (
        <section className="referee-step">
          <p className="referee-question">Leg beendet!</p>
          {legs !== null && <p className="referee-result">{legs}</p>}
          <p className="referee-question">{`${currentName(match)} beginnt das nächste Leg.`}</p>
          <button
            type="button"
            className="referee-primary"
            onClick={() => act('next_leg')}
            disabled={busy}
          >
            Leg starten
          </button>
        </section>
      )}

      {status === 'finished' && (
        <section className="referee-step">
          <p className="referee-question">Spiel beendet!</p>
          <p className="referee-result">{winnerText(match)}</p>
          {legs !== null && <p className="referee-question">{legs}</p>}
          <button
            type="button"
            className="referee-primary"
            onClick={() => act('rematch')}
            disabled={busy}
          >
            Revanche
          </button>
        </section>
      )}

      <RefereeFooter
        canUndo={match.can_undo}
        onUndo={() => act('undo')}
        canLeave
        leaveText="Eingabe abgeben"
        onLeave={() => void leave(releaseQuickmatch)}
        busy={busy}
      />
    </div>
  )
}

/** Entry of the quickmatch that runs on the main screen. */
export default function QuickmatchPage() {
  const { quickmatch, hasFailed, load, refresh } = useLiveQuickmatch()

  if (quickmatch === undefined) {
    return (
      <RefereeLoading
        error={hasFailed ? 'Das Quickmatch konnte nicht geladen werden.' : null}
        onRetry={refresh}
      />
    )
  }
  if (quickmatch === null) return <Notice text="Gerade läuft kein Quickmatch." />
  if (!quickmatch.is_open) {
    return (
      <Notice text="Das Quickmatch ist auf dem Hauptbildschirm gerade nicht offen.">
        <p className="referee-question">Sobald es weitergeht, erscheint es hier.</p>
      </Notice>
    )
  }
  if (quickmatch.controller_id !== getStoredPlayerId()) {
    return <Elsewhere match={quickmatch} onChanged={refresh} />
  }
  return <Entry match={quickmatch} load={load} />
}
