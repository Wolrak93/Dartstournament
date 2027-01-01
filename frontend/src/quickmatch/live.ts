import type { LiveQuickmatchState } from '../api/types'
import { dartLabel } from '../utils/dartFields'
import { canUndo, replay, type Quickmatch, type QuickmatchState, type ThrownDart } from './engine'

/** Status of a match; the next leg waits until somebody has started it. */
export function playStatus(
  { winner, last }: QuickmatchState,
  visitCount: number,
  /** Number of visits at which the last leg was started by hand */
  startedAt: number | null,
): 'playing' | 'leg_done' | 'finished' {
  if (winner !== null) return 'finished'
  return last?.legWon === true && startedAt !== visitCount ? 'leg_done' : 'playing'
}

/** The match as the phones get to see it. */
export function liveState(
  match: Quickmatch,
  status: LiveQuickmatchState['status'],
  computerDarts: ThrownDart[] = [],
): LiveQuickmatchState {
  const { settings } = match
  const state = replay(match)
  const [first, second] = settings.sides.map((side) => ({
    kind: side.kind,
    name: side.name,
    player_id: side.kind === 'human' ? side.playerId : null,
  }))
  return {
    match: match.id,
    rematch_of: match.rematchOf ?? null,
    status,
    total_visits: match.visits.length,
    leg: state.legNumber,
    sides: [first, second],
    current: state.current,
    remaining: state.remaining,
    legs: state.legs,
    sets: state.sets,
    legs_to_win: settings.legsToWin,
    sets_to_win: settings.setsToWin,
    single_out: state.singleOut,
    can_undo: canUndo(match),
    winner: state.winner,
    computer_darts: computerDarts.map(({ value, band }) => dartLabel(value, band)),
  }
}
