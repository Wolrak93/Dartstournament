const TOKEN_KEY = 'admin_token'

const lockListeners = new Set<() => void>()

export function getAdminToken(): string | null {
  return localStorage.getItem(TOKEN_KEY)
}

export function setAdminToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token)
}

/** Locks the start page. The open page then asks for the PIN again. */
export function lockAdmin(): void {
  localStorage.removeItem(TOKEN_KEY)
  lockListeners.forEach((listener) => listener())
}

export function onAdminLock(listener: () => void): () => void {
  lockListeners.add(listener)
  return () => {
    lockListeners.delete(listener)
  }
}
