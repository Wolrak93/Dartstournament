import { useEffect, useEffectEvent, useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import CameraFieldSelector from '../camera/CameraFieldSelector'
import ElsewhereBar from '../camera/ElsewhereBar'
import { useCameraEntry } from '../camera/useCameraEntry'
import DartFieldSelector from '../components/DartFieldSelector'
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
import { LegOverlay, MatchOverlay } from './ResultOverlays'
import ScorePanel from './ScorePanel'
import { loadMatch, saveMatch } from './storage'
import { useAdvice } from './useAdvice'
import { useComputerTurn } from './useComputerTurn'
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

  const isBetweenLegs =
    winner === null && state.last?.legWon === true && startedAt !== visitCount
  const isPlaying = winner === null && !isBetweenLegs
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
  const camera = useCameraEntry(
    isPlaying && !isComputer
      ? { game: `quickmatch:${match.id}`, leg: state.legNumber, visit: visitCount }
      : null,
  )
  const pending = isComputer
    ? {
        total: computer.darts.reduce((sum, dart) => sum + dart.value, 0),
        count: computer.darts.length,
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

  function handleVisit(darts: ThrownDart[]) {
    const next = addVisit(match, darts)
    const { last } = replay(next)
    update(next)
    if (last === null) return
    if (last.legWon) playWin()
    else if (last.isBust) playBust()
    else playScore(last.total)
  }

  function handleUndo() {
    const next = undo(match)
    stopAudio()
    update(next)
    // The leg that was won before is played again.
    if (startedAt !== null && next.visits.length < startedAt) setStartedAt(null)
  }

  function handleNextLeg() {
    setStartedAt(visitCount)
    playGameOn()
  }

  function handleRematch() {
    saveMatch(rematch(match))
    navigate('/quickmatch/versus', { replace: true })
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
    disabled: isComputer || hasPopup,
  }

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
          {/* Keeps its place while the computer throws, so that nothing moves. */}
          <div style={{ visibility: isComputer ? 'hidden' : 'visible' }}>
            {camera.isOn ? (
              <CameraFieldSelector key={visitCount} camera={camera} {...entryProps} />
            ) : (
              <>
                <ElsewhereBar camera={camera} />
                <DartFieldSelector key={visitCount} clearOnConfirm={false} {...entryProps} />
              </>
            )}
          </div>
          {isComputer && (
            <div className="phone-entry qm-computer">
              {computer.error === null ? (
                <ol className="phone-darts" aria-label="Darts des Computers">
                  {[0, 1, 2].map((index) => {
                    const dart = computer.darts.at(index)
                    return <li key={index}>{dart ? dartLabel(dart.value, dart.band) : '—'}</li>
                  })}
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

      {isBetweenLegs && (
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
