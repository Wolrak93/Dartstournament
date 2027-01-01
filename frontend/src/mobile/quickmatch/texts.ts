import type { LiveQuickmatch } from '../../api/types'

/** "Sätze 0 : 1 · Legs 2 : 0", or null if the match is a single leg. */
export function legsText(match: LiveQuickmatch): string | null {
  const parts = [
    match.sets_to_win > 1 && `Sätze ${match.sets.join(' : ')}`,
    match.legs_to_win > 1 && `Legs ${match.legs.join(' : ')}`,
  ].filter(Boolean)
  return parts.length > 0 ? parts.join(' · ') : null
}

export const currentName = (match: LiveQuickmatch): string => match.sides[match.current].name

export const winnerText = (match: LiveQuickmatch): string =>
  `Sieger: ${match.winner !== null ? match.sides[match.winner].name : '?'}`
