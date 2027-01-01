/**
 * Rules of the quickmatch. A match is only its settings and the visits; everything else
 * is calculated from them, so a correction just removes visits.
 */

export type SideIndex = 0 | 1

export type Finish = 'double' | 'single' | 'switch'

export type Side =
  // playerId: null for a guest
  | { kind: 'human'; playerId: number | null; name: string }
  | { kind: 'computer'; average: number; name: string }

export interface QuickmatchSettings {
  sides: [Side, Side]
  startingPoints: number
  legsToWin: number // legs that win a set
  setsToWin: number
  finish: Finish
  switchAfter: number // Double-Out visits per player and leg, only for 'switch'
  firstThrow: SideIndex | 'random'
}

export interface ThrownDart {
  value: number
  band: string
}

export interface Quickmatch {
  id: string // tells the cameras one match from another
  settings: QuickmatchSettings
  firstSide: SideIndex
  visits: ThrownDart[][]
}

export interface VisitOutcome {
  side: SideIndex
  total: number // 0 for a bust
  isBust: boolean
  legWon: boolean
}

export interface QuickmatchState {
  current: SideIndex
  remaining: [number, number]
  legs: [number, number] // in the current set
  sets: [number, number]
  averages: [number, number]
  visitsInLeg: [number, number]
  legNumber: number // counted through the whole match
  singleOut: boolean // for the current side
  winner: SideIndex | null
  last: VisitOutcome | null
  visitSides: SideIndex[]
}

function otherSide(side: SideIndex): SideIndex {
  return side === 0 ? 1 : 0
}

/** Not with crypto.randomUUID, which only exists with HTTPS or on localhost. */
export function randomId(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`
}

export function createMatch(
  settings: QuickmatchSettings,
  random: () => number = Math.random,
): Quickmatch {
  const drawn = random() < 0.5 ? 0 : 1
  const firstSide = settings.firstThrow === 'random' ? drawn : settings.firstThrow
  return { id: randomId(), settings, firstSide, visits: [] }
}

/** The same match again; the other side has the first throw. */
export function rematch(match: Quickmatch): Quickmatch {
  return {
    id: randomId(),
    settings: match.settings,
    firstSide: otherSide(match.firstSide),
    visits: [],
  }
}

function scoreVisit(darts: ThrownDart[], remaining: number, singleOut: boolean) {
  const total = darts.reduce((sum, dart) => sum + dart.value, 0)
  const left = remaining - total
  let running = 0
  const finishing = darts.find((dart) => {
    running += dart.value
    return running === remaining
  })
  const onDouble = finishing?.band === 'double' || finishing?.band === 'bullseye'
  const isBust = left < 0 || (!singleOut && (left === 1 || (left === 0 && !onDouble)))
  return { total: isBust ? 0 : total, isBust, legWon: !isBust && left === 0 }
}

export function replay({ settings, firstSide, visits }: Quickmatch): QuickmatchState {
  const { startingPoints, legsToWin, setsToWin, finish, switchAfter } = settings
  let current = firstSide
  let remaining: [number, number] = [startingPoints, startingPoints]
  let legs: [number, number] = [0, 0]
  const sets: [number, number] = [0, 0]
  let visitsInLeg: [number, number] = [0, 0]
  let legNumber = 1
  let winner: SideIndex | null = null
  let last: VisitOutcome | null = null
  const visitSides: SideIndex[] = []
  const points = [0, 0]

  const isSingleOut = () =>
    finish === 'single' || (finish === 'switch' && visitsInLeg[current] >= switchAfter)

  for (const darts of visits) {
    if (winner !== null) break
    last = { side: current, ...scoreVisit(darts, remaining[current], isSingleOut()) }
    visitSides.push(current)
    points[current] += last.total
    remaining[current] -= last.total
    visitsInLeg[current] += 1

    if (!last.legWon) {
      current = otherSide(current)
      continue
    }
    legs[current] += 1
    const setWon = legs[current] === legsToWin
    if (setWon) sets[current] += 1
    if (sets[current] === setsToWin) {
      // Legs and remaining points are kept for the result.
      winner = current
      continue
    }
    if (setWon) legs = [0, 0]
    legNumber += 1
    remaining = [startingPoints, startingPoints]
    visitsInLeg = [0, 0]
    current = legNumber % 2 === 1 ? firstSide : otherSide(firstSide)
  }

  const average = (side: SideIndex) => {
    const count = visitSides.filter((thrower) => thrower === side).length
    return count === 0 ? 0 : points[side] / count
  }

  return {
    current,
    remaining,
    legs,
    sets,
    averages: [average(0), average(1)],
    visitsInLeg,
    legNumber,
    singleOut: isSingleOut(),
    winner,
    last,
    visitSides,
  }
}

export function addVisit(match: Quickmatch, darts: ThrownDart[]): Quickmatch {
  return { ...match, visits: [...match.visits, darts] }
}

function lastHumanVisit(match: Quickmatch): number {
  const { sides } = match.settings
  return replay(match)
    .visitSides.map((side) => sides[side].kind === 'human')
    .lastIndexOf(true)
}

export function canUndo(match: Quickmatch): boolean {
  return lastHumanVisit(match) >= 0
}

/** Goes back to before the last visit of a human; visits of the computer after it go too. */
export function undo(match: Quickmatch): Quickmatch {
  const index = lastHumanVisit(match)
  return index < 0 ? match : { ...match, visits: match.visits.slice(0, index) }
}
