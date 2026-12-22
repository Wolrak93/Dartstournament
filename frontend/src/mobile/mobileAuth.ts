const TOKEN_KEY = 'mobile_token'
const PLAYER_ID_KEY = 'mobile_player_id'
const PLAYER_NAME_KEY = 'mobile_player_name'

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY)
}

export function setToken(token: string, playerId?: number, playerName?: string): void {
  localStorage.setItem(TOKEN_KEY, token)
  if (playerId !== undefined) {
    localStorage.setItem(PLAYER_ID_KEY, String(playerId))
  }
  if (playerName !== undefined) {
    localStorage.setItem(PLAYER_NAME_KEY, playerName)
  }
}

export function clearToken(): void {
  localStorage.removeItem(TOKEN_KEY)
  localStorage.removeItem(PLAYER_ID_KEY)
  localStorage.removeItem(PLAYER_NAME_KEY)
}

export function isLoggedIn(): boolean {
  return getToken() !== null
}

export function getStoredPlayerName(): string | null {
  return localStorage.getItem(PLAYER_NAME_KEY)
}

export function getStoredPlayerId(): number | null {
  const val = localStorage.getItem(PLAYER_ID_KEY)
  return val !== null ? Number(val) : null
}
