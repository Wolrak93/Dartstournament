import type { BettingMatch, BetSide } from '../../api/types'

const KO_ROUNDS: Record<number, string> = { 1: 'Viertelfinale', 2: 'Halbfinale' }

export const roundLabel = (match: BettingMatch): string => {
  if (match.round_type === 'ko') {
    // Round 3 holds the third-place match and the final (the only match with legs).
    const lastRound = match.legs_to_win > 1 ? 'Finale' : 'Spiel um Platz 3'
    return KO_ROUNDS[match.round_number] ?? lastRound
  }
  const name = match.round_type === 'vorrunde' ? 'Vorrunde' : 'Nebenrunde'
  return `${name} · Runde ${match.round_number}`
}

export const teamName = (match: BettingMatch, side: BetSide): string =>
  side === 1 ? match.team1_name : match.team2_name

export const opponentName = (match: BettingMatch, side: BetSide): string =>
  side === 1 ? match.team2_name : match.team1_name
