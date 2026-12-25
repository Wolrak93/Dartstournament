import type { Tournament } from '../api/types'

// The backend refuses longer names.
export const MAX_TOURNAMENT_NAME = 60

export function formatDate(isoString: string): string {
  const d = new Date(isoString)
  return d.toLocaleDateString('de-DE', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** The name shown for a tournament without a name of its own. */
export const defaultTournamentName = (tournament: Tournament): string =>
  `Turnier vom ${formatDate(tournament.created_at)}`
