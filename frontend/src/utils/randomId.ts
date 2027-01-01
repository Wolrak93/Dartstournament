/** Not with crypto.randomUUID: phones use http, where it does not exist. */
export function randomId(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`
}
