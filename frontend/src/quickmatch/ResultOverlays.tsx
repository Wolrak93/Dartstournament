import type { ReactNode } from 'react'
import type { QuickmatchSettings, QuickmatchState, SideIndex } from './engine'

interface OverlayProps {
  settings: QuickmatchSettings
  state: QuickmatchState
  children: ReactNode // buttons
}

function Overlay({ children }: { children: ReactNode }) {
  return (
    <div className="score-overlay score-overlay--finished" role="dialog" aria-modal="true">
      <div className="score-overlay-content">{children}</div>
    </div>
  )
}

/** Between two legs. */
export function LegOverlay({ settings, state, children }: OverlayProps) {
  if (state.last === null) return null
  // The legs only start from zero again after a set.
  const setWon = state.legs[0] + state.legs[1] === 0
  const score = (label: string, [first, second]: [number, number]) => (
    <div className="score-overlay-legs">{`${label} ${String(first)} : ${String(second)}`}</div>
  )
  return (
    <Overlay>
      <div className="score-overlay-winner-name">
        {`${setWon ? 'Satz' : 'Leg'} gewonnen: ${settings.sides[state.last.side].name}`}
      </div>
      {settings.setsToWin > 1 && score('Sätze', state.sets)}
      {settings.legsToWin > 1 && score('Legs', state.legs)}
      <div className="score-overlay-sub">
        {`${settings.sides[state.current].name} beginnt das nächste Leg.`}
      </div>
      {children}
    </Overlay>
  )
}

/** After the match. */
export function MatchOverlay({ settings, state, children }: OverlayProps) {
  if (state.winner === null) return null
  const result = (side: SideIndex) => {
    if (settings.setsToWin > 1) {
      return state.sets[side] === 1 ? '1 Satz' : `${String(state.sets[side])} Sätze`
    }
    if (settings.legsToWin > 1) {
      return state.legs[side] === 1 ? '1 Leg' : `${String(state.legs[side])} Legs`
    }
    return `${String(state.remaining[side])} Rest`
  }
  return (
    <Overlay>
      <div className="score-overlay-title">Spiel beendet!</div>
      <div className="score-overlay-winner-name">
        {`Sieger: ${settings.sides[state.winner].name}`}
      </div>
      <div className="score-overlay-scores">
        {([0, 1] as const).map((side) => (
          <span key={side}>
            {`${settings.sides[side].name}: ${result(side)}, Average ${state.averages[side].toFixed(2)}`}
          </span>
        ))}
      </div>
      {children}
    </Overlay>
  )
}
