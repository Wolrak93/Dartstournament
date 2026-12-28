import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { getPlayers } from '../api/client'
import type { Player } from '../api/types'
import { createMatch, replay, type Finish, type QuickmatchSettings, type Side } from './engine'
import Stepper from './Stepper'
import { loadMatch, saveMatch } from './storage'
import '../screens/SetupScreen.css'
import './setup.css'

const PRESET_POINTS = [301, 501, 701]
const MIN_POINTS = 101
const MAX_POINTS = 1001

const DEFAULTS = {
  startingPoints: 501,
  legsToWin: 1,
  setsToWin: 1,
  finish: 'double',
  switchAfter: 15,
  firstThrow: 'random',
} satisfies Omit<QuickmatchSettings, 'sides'>
const DEFAULT_AVERAGE = 40

const FINISHES: [Finish, string][] = [
  ['double', 'Double-Out'],
  ['single', 'Single-Out'],
  ['switch', 'Wechsel zu Single-Out'],
]

/** Value of the selection of a side: '', 'guest', 'computer' or the id of a player. */
type Choice = string

function toChoice(side: Side | undefined): Choice {
  if (side === undefined) return ''
  if (side.kind === 'computer') return 'computer'
  return side.playerId === null ? 'guest' : String(side.playerId)
}

export default function QuickmatchSetupScreen() {
  const navigate = useNavigate()
  const [lastMatch] = useState(loadMatch)
  const last = lastMatch?.settings
  const initial = last ?? DEFAULTS
  const isRunning = lastMatch !== null && replay(lastMatch).winner === null

  const [players, setPlayers] = useState<Player[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [choices, setChoices] = useState<[Choice, Choice]>([
    toChoice(last?.sides[0]),
    toChoice(last?.sides[1]),
  ])
  const [average, setAverage] = useState(
    last?.sides.find((side) => side.kind === 'computer')?.average ?? DEFAULT_AVERAGE,
  )
  const [hasOtherPoints, setHasOtherPoints] = useState(
    !PRESET_POINTS.includes(initial.startingPoints),
  )
  const [points, setPoints] = useState(String(initial.startingPoints))
  const [legsToWin, setLegsToWin] = useState(initial.legsToWin)
  const [setsToWin, setSetsToWin] = useState(initial.setsToWin)
  const [finish, setFinish] = useState<Finish>(initial.finish)
  const [switchAfter, setSwitchAfter] = useState(initial.switchAfter)
  const [firstThrow, setFirstThrow] = useState<QuickmatchSettings['firstThrow']>(
    initial.firstThrow,
  )

  useEffect(() => {
    getPlayers()
      .then((all) => setPlayers(all.filter((player) => !player.is_spectator)))
      .catch((err: Error) => setLoadError(err.message))
  }, [])

  function toSide(index: 0 | 1): Side | null {
    const choice = choices[index]
    if (choice === '') return null
    if (choice === 'computer') return { kind: 'computer', average, name: 'Computer' }
    if (choice === 'guest') {
      const isOnlyGuest = choices[1 - index] !== 'guest'
      const name = isOnlyGuest ? 'Gast' : `Gast ${String(index + 1)}`
      return { kind: 'human', playerId: null, name }
    }
    const player = players?.find(({ id }) => String(id) === choice)
    return player ? { kind: 'human', playerId: player.id, name: player.name } : null
  }

  const sides = [toSide(0), toSide(1)] as const
  const startingPoints = Number(points)
  const arePointsValid =
    Number.isInteger(startingPoints) &&
    startingPoints >= MIN_POINTS &&
    startingPoints <= MAX_POINTS

  let problem: string | null = null
  if (sides[0] === null || sides[1] === null) problem = 'Bitte beide Seiten auswählen.'
  else if (!arePointsValid) {
    problem = `Startpunkte: bitte eine ganze Zahl von ${MIN_POINTS} bis ${MAX_POINTS} eingeben.`
  }

  function handleStart() {
    if (problem !== null || sides[0] === null || sides[1] === null) return
    saveMatch(
      createMatch({
        sides: [sides[0], sides[1]],
        startingPoints,
        legsToWin,
        setsToWin,
        finish,
        switchAfter,
        firstThrow,
      }),
    )
    navigate('/quickmatch/versus')
  }

  function toggleButton(label: string, isActive: boolean, onClick: () => void) {
    return (
      <button
        key={label}
        type="button"
        className={`mode-btn${isActive ? ' mode-btn--active' : ''}`}
        aria-pressed={isActive}
        onClick={onClick}
      >
        {label}
      </button>
    )
  }

  function renderSide(index: 0 | 1) {
    const other = choices[1 - index]
    const label = `Seite ${String(index + 1)}`
    return (
      <label className="qm-side">
        <span>{label}</span>
        <select
          aria-label={label}
          value={sides[index] === null ? '' : choices[index]}
          onChange={(event) => {
            const choice = event.target.value
            setChoices((prev) => (index === 0 ? [choice, prev[1]] : [prev[0], choice]))
          }}
        >
          <option value="">Spieler wählen</option>
          <option value="guest">Gast</option>
          <option value="computer" disabled={other === 'computer'}>
            Computer
          </option>
          {players?.map((player) => (
            <option key={player.id} value={player.id} disabled={other === String(player.id)}>
              {player.name}
            </option>
          ))}
        </select>
      </label>
    )
  }

  return (
    <main className="setup-screen">
      <h1 className="setup-title">Backsberger Open</h1>
      <h2 className="setup-subtitle">Quickmatch</h2>

      <button type="button" className="setup-back-btn" onClick={() => navigate('/')}>
        ← Zurück zur Übersicht
      </button>

      {isRunning && (
        <p className="qm-running">Es läuft noch ein Quickmatch. Ein neues Spiel ersetzt es.</p>
      )}
      {loadError !== null && (
        <p className="setup-error">Spieler konnten nicht geladen werden: {loadError}</p>
      )}

      <section>
        <h3 className="setup-section-title">Wer spielt?</h3>
        <div className="qm-sides">
          {renderSide(0)}
          {renderSide(1)}
        </div>
        {choices.includes('computer') && (
          <label className="qm-slider">
            <span>Genauigkeit: Average ca. {average}</span>
            <input
              type="range"
              min={10}
              max={100}
              step={5}
              value={average}
              onChange={(event) => setAverage(Number(event.target.value))}
            />
          </label>
        )}
      </section>

      <section>
        <h3 className="setup-section-title">Startpunkte</h3>
        <div className="mode-toggle">
          {PRESET_POINTS.map((preset) =>
            toggleButton(String(preset), !hasOtherPoints && startingPoints === preset, () => {
              setHasOtherPoints(false)
              setPoints(String(preset))
            }),
          )}
          {toggleButton('Andere', hasOtherPoints, () => setHasOtherPoints(true))}
        </div>
        {hasOtherPoints && (
          <input
            type="number"
            className="setup-name-input qm-points"
            aria-label="Andere Startpunkte"
            min={MIN_POINTS}
            max={MAX_POINTS}
            value={points}
            onChange={(event) => setPoints(event.target.value)}
          />
        )}
      </section>

      <section>
        <h3 className="setup-section-title">Legs und Sätze</h3>
        <div className="qm-steppers">
          <Stepper label="Gewinnlegs" value={legsToWin} min={1} max={9} onChange={setLegsToWin} />
          <Stepper label="Gewinnsätze" value={setsToWin} min={1} max={9} onChange={setSetsToWin} />
        </div>
        <p className="setup-hint">
          So viele Legs braucht man für einen Satz und so viele Sätze für den Sieg.
        </p>
      </section>

      <section>
        <h3 className="setup-section-title">Finish</h3>
        <div className="mode-toggle">
          {FINISHES.map(([value, label]) =>
            toggleButton(label, finish === value, () => setFinish(value)),
          )}
        </div>
        {finish === 'switch' && (
          <div className="qm-steppers qm-switch">
            <Stepper
              label="Aufnahmen vor dem Wechsel"
              value={switchAfter}
              min={1}
              max={99}
              onChange={setSwitchAfter}
            />
          </div>
        )}
      </section>

      <section>
        <h3 className="setup-section-title">Wer beginnt?</h3>
        <div className="mode-toggle">
          {toggleButton(sides[0]?.name ?? 'Seite 1', firstThrow === 0, () => setFirstThrow(0))}
          {toggleButton(sides[1]?.name ?? 'Seite 2', firstThrow === 1, () => setFirstThrow(1))}
          {toggleButton('Zufall', firstThrow === 'random', () => setFirstThrow('random'))}
        </div>
      </section>

      {problem !== null && (
        <p className="setup-validation" role="alert">
          {problem}
        </p>
      )}
      <button
        type="button"
        className="start-btn"
        disabled={problem !== null}
        onClick={handleStart}
      >
        Spiel starten
      </button>
    </main>
  )
}
