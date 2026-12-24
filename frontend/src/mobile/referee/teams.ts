import type { MatchRead, Player } from '../../api/types'

export type PlayerMap = Map<number, Player>

/** In doubles, player1 + player3 play against player2 + player4. */
export const teamIds = (match: MatchRead): [number[], number[]] => {
  const existing = (ids: (number | null)[]) => ids.filter((id): id is number => id !== null)
  return [
    existing([match.player1_id, match.player3_id]),
    existing([match.player2_id, match.player4_id]),
  ]
}

export const playerName = (players: PlayerMap, id: number | null): string =>
  (id !== null && players.get(id)?.name) || '?'

export const teamName = (players: PlayerMap, ids: number[]): string =>
  ids.map((id) => playerName(players, id)).join(' & ')
