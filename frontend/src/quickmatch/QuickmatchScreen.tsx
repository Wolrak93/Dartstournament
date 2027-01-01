import { useEffect, useEffectEvent, useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import type { LiveQuickmatchState, QuickmatchAction } from '../api/types'
import CameraFieldSelector from '../camera/CameraFieldSelector'
import ElsewhereBar from '../camera/ElsewhereBar'
import { useCameraEntry } from '../camera/useCameraEntry'
import DartFieldSelector from '../components/DartFieldSelector'
import RefereeBar from '../components/RefereeBar'
import { SingleOutPopup } from '../components/SingleOutPopup'
import { useAudio } from '../hooks/useAudio'
import { currentCheckoutText, currentFinishText } from '../utils/checkout'
import { dartLabel, type DartField } from '../utils/dartFields'
import {
  addVisit,
  canUndo,
  rematch,
  replay,
  undo,
  type Quickmatch,
  type SideIndex,
  type ThrownDart,
} from './engine'
import { liveState, playStatus } from './live'
import { LegOverlay, MatchOverlay } from './ResultOverlays'
import ScorePanel from './ScorePanel'
import { loadMatch, saveMatch } from './storage'
import { useAdvice } from './useAdvice'
import { useComputerTurn } from './useComputerTurn'
import { useQuickmatchHost } from './useQuickmatchHost'
import '../screens/ScoreEntryScreen.css'
import './match.css'

const NO_DARTS = { total: 0, count: 0 }

/** Main screen of the stored match. */
export default function QuickmatchScreen() {
  const [stored] = useState(loadMatch)
  if (stored === null) return <Navigate to="/quickmatch" replace />
  return <RunningQuickmatch stored={stored} />
}

function RunningQuickmatch({ stored }: { stored: Quickmatch }) {
  const navigate = useNavigate()
  const { playScore, playBust, playWin, playGameOn, stop: stopAudio } = useAudio()

  const [match, setMatch] = useState(stored)
  const [entered, setEntered] = useState(NO_DARTS)
  // Number of visits at which the referee started the next leg
  const [startedAt, setStartedAt] = useState<number | null>(null)
  // Leg whose Single-Out was announced
  const [announced, setAnnounced] = useState<number | null>(null)

  const { settings } = match
  const { sides } = settings
  const visitCount = match.visits.length
  const state = replay(match)
  const { current, remaining, singleOut, winner } = state
  const side = sides[current]

  const status = playStatus(state, visitCount, startedAt)
  const isPlaying = status === 'playing'
  // A match that is Single-Out from the start is announced only once.
  const announcement = settings.finish === 'single' ? 0 : state.legNumber
  const hasPopup = isPlaying && singleOut && announced !== announcement

  const computer = useComputerTurn(
    isPlaying && !hasPopup && side.kind === 'computer'
      ? { average: side.average, remaining: remaining[current], singleOut, visit: visitCount }
      : null,
    handleVisit,
  )
  const advice = useAdvice(
    isPlaying && side.kind === 'human'
      ? { playerId: side.playerId, remaining: remaining[current], singleOut }
      : null,
  )

  const isComputer = side.kind === 'computer'
  const phone = useQuickmatchHost(liveState(match, status, computer.darts), handleAction)
  const isOnPhone = phone.controller !== null
  const camera = useCameraEntry(
    isPlaying && !isComputer && phone.isReady && !isOnPhone
      ? { game: `quickmatch:${match.id}`, leg: state.legNumber, visit: visitCount }
      : null,
  )
  // The darts of the main screen are gone when a phone takes over.
  if (isOnPhone && entered !== NO_DARTS) setEntered(NO_DARTS)
  const shownDarts = isComputer ? computer.darts : phone.darts
  const pending =
    isComputer || isOnPhone
      ? {
          total: shownDarts.reduce((sum, dart) => sum + dart.value, 0),
          count: shownDarts.length,
        }
      : entered

  const onOpened = useEffectEvent(() => {
    if (isPlaying) playGameOn()
  })
  useEffect(() => onOpened(), [])

  function update(next: Quickmatch) {
    saveMatch(next)
    setMatch(next)
    setEntered(NO_DARTS)
  }

  function handleVisit(darts: ThrownDart[]): Quickmatch {
    const next = addVisit(match, darts)
    const { last } = replay(next)
    update(next)
    if (last?.legWon) playWin()
    else if (last?.isBust) playBust()
    else if (last) playScore(last.total)
    return next
  }

  function handleUndo(): Quickmatch {
    const next = undo(match)
    stopAudio()
    update(next)
    // The leg that was won before is played again.
    if (startedAt !== null && next.visits.length < startedAt) setStartedAt(null)
    return next
  }

  function handleNextLeg() {
    setStartedAt(visitCount)
    playGameOn()
  }

  function handleRematch(): Quickmatch {
    const next = rematch(match)
    saveMatch(next)
    navigate('/quickmatch/versus', { replace: true })
    return next
  }

  /** Carries out what the phone asks for, unless it has shown an older state. */
  function handleAction({
    match: id,
    total_visits: totalVisits,
    action,
    darts,
  }: QuickmatchAction): LiveQuickmatchState | null {
    if (id !== match.id || totalVisits !== visitCount) return null
    // A leg that was won has to be started first, also after a correction.
    const stateAfter = (next: Quickmatch) =>
      liveState(next, playStatus(replay(next), next.visits.length, startedAt))

    if (action === 'visit' && isPlaying && !isComputer) return stateAfter(handleVisit(darts))
    if (action === 'undo' && canUndo(match)) return stateAfter(handleUndo())
    if (action === 'next_leg' && status === 'leg_done') {
      handleNextLeg()
      return liveState(match, 'playing')
    }
    if (action === 'rematch' && status === 'finished') {
      return liveState(handleRematch(), 'versus')
    }
    return null
  }

  function renderPanel(index: SideIndex) {
    const isActive = isPlaying && index === current
    const texts = isActive && !isComputer && advice !== null ? advice : null
    const score = remaining[index]
    return (
      <ScorePanel
        name={sides[index].name}
        isActive={isActive}
        remaining={score}
        average={state.averages[index]}
        pendingTotal={isActive ? pending.total : 0}
        singleOut={
          settings.finish === 'switch'
            ? { visits: state.visitsInLeg[index], after: settings.switchAfter }
            : null
        }
        checkout={
          texts && currentCheckoutText({ ...texts, single_out_mode: singleOut }, score, pending)
        }
        finish={texts && currentFinishText(texts, score, pending)}
      />
    )
  }

  const entryProps = {
    onConfirm: (darts: (DartField | null)[]) =>
      handleVisit(
        darts.map((dart) => ({ value: dart?.value ?? 0, band: dart?.band ?? 'miss' })),
      ),
    onDartsChange: (total: number, count: number) => setEntered({ total, count }),
    disabled: isComputer || isOnPhone || hasPopup,
  }

  // Cleared for every visit and when the entry changes hands
  const entryKey = `${String(visitCount)}${isOnPhone ? ' phone' : ''}`
  const labels = isComputer
    ? computer.darts.map(({ value, band }) => dartLabel(value, band))
    : phone.darts.map(({ label }) => label)

  const undoButton = (className: string) =>
    canUndo(match) && (
      <button type="button" className={className} aria-label="Letzten Wurf korrigieren" onClick={handleUndo}>
        ↩ Letzten Wurf korrigieren
      </button>
    )

  const hasLegs = settings.legsToWin > 1
  const hasSets = settings.setsToWin > 1
  const position = [
    hasSets && `Satz ${String(state.sets[0] + state.sets[1] + 1)}`,
    hasLegs && `Leg ${String(state.legs[0] + state.legs[1] + 1)}`,
  ].filter(Boolean)
  const score = (label: string, [first, second]: [number, number]) => (
    <>
      <span className="score-legs">{`${String(first)} : ${String(second)}`}</span>
      <span className="score-legs-label">{label}</span>
    </>
  )

  return (
    <div className="score-screen">
      <div className="score-header">
        <span className="score-round-label">
          {['Quickmatch', ...(winner === null ? position : [])].join(' — ')}
        </span>
        {isPlaying && singleOut && (
          <span className="score-single-out-badge score-single-out-badge--active">
            ✓ Single-Out aktiv
          </span>
        )}
      </div>

      <div className="score-panels">
        {renderPanel(0)}
        <div className={`score-vs${hasLegs || hasSets ? ' score-vs--legs' : ''}`}>
          {hasSets && score('Sätze', state.sets)}
          {hasLegs && score('Legs', state.legs)}
          {!hasSets && !hasLegs && 'VS'}
        </div>
        {renderPanel(1)}
      </div>

      {isPlaying && (
        <div className="qm-entry">
          {/* Keeps its place during the entry of others, so that nothing moves. */}
          <div style={{ visibility: isComputer || isOnPhone ? 'hidden' : 'visible' }}>
            {camera.isOn ? (
              <CameraFieldSelector key={entryKey} camera={camera} {...entryProps} />
            ) : (
              <>
                <ElsewhereBar camera={camera} />
                <DartFieldSelector key={entryKey} clearOnConfirm={false} {...entryProps} />
              </>
            )}
          </div>
          {(isComputer || isOnPhone) && (
            <div className="phone-entry qm-other">
              {!isComputer || computer.error === null ? (
                <ol
                  className="phone-darts"
                  aria-label={isComputer ? 'Darts des Computers' : 'Darts vom Handy'}
                >
                  {[0, 1, 2].map((index) => (
                    <li key={index}>{labels.at(index) ?? '—'}</li>
                  ))}
                </ol>
              ) : (
                <>
                  <p className="score-inline-error" role="alert">
                    Der Computer kann nicht werfen: {computer.error}
                  </p>
                  <button
                    type="button"
                    className="score-btn score-btn--primary"
                    onClick={computer.retry}
                  >
                    Erneut versuchen
                  </button>
                </>
              )}
              {phone.controller !== null && (
                <RefereeBar
                  label="Eingabe am Handy"
                  refereeName={phone.controller}
                  onTakeOver={async () => phone.takeOver()}
                />
              )}
            </div>
          )}
        </div>
      )}

      {isPlaying && (
        <div className="score-undo-bar qm-bar">
          <button type="button" className="qm-menu-btn" onClick={() => navigate('/')}>
            Hauptmenü
          </button>
          {undoButton('score-undo-btn')}
        </div>
      )}

      {status === 'leg_done' && (
        <LegOverlay settings={settings} state={state}>
          <button type="button" className="score-btn score-btn--primary" onClick={handleNextLeg}>
            Leg starten
          </button>
          {undoButton('score-btn score-btn--undo')}
        </LegOverlay>
      )}

      {winner !== null && (
        <MatchOverlay settings={settings} state={state}>
          <button type="button" className="score-btn score-btn--primary" onClick={handleRematch}>
            Revanche
          </button>
          <div className="qm-actions">
            <button type="button" className="qm-menu-btn" onClick={() => navigate('/quickmatch')}>
              Neue Einstellungen
            </button>
            <button type="button" className="qm-menu-btn" onClick={() => navigate('/')}>
              Hauptmenü
            </button>
          </div>
          {undoButton('score-btn score-btn--undo')}
        </MatchOverlay>
      )}

      {hasPopup && <SingleOutPopup onDone={() => setAnnounced(announcement)} />}
    </div>
  )
}
