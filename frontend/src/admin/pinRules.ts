/** Why a new PIN cannot be used, or null. */
export function newPinError(pin: string, repeated: string): string | null {
  if (!/^[0-9]{4,8}$/.test(pin)) return 'Die PIN braucht 4 bis 8 Ziffern.'
  if (pin !== repeated) return 'Die beiden PINs stimmen nicht überein.'
  return null
}
