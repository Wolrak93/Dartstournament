import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// API_BASE and WS_BASE are evaluated at import time, so re-import per test.
const loadClient = () => import('../api/client')

describe('API base URLs', () => {
  beforeEach(() => {
    vi.resetModules()
    // Independent of any VITE_API_URL set on the developer's machine.
    vi.stubEnv('VITE_API_URL', undefined)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('uses the same-origin /api prefix by default', async () => {
    const { API_BASE, playerPhotoUrl } = await loadClient()
    expect(API_BASE).toBe('/api')
    expect(playerPhotoUrl('Lars.png')).toBe('/api/static/Lars.png')
  })

  it('derives the WebSocket URL from the page host', async () => {
    vi.stubGlobal('location', { protocol: 'http:', host: '192.168.1.20:5173' })
    const { WS_BASE } = await loadClient()
    expect(WS_BASE).toBe('ws://192.168.1.20:5173/api')
  })

  it('uses wss when the page is served over https', async () => {
    vi.stubGlobal('location', { protocol: 'https:', host: 'demo.trycloudflare.com' })
    const { WS_BASE } = await loadClient()
    expect(WS_BASE).toBe('wss://demo.trycloudflare.com/api')
  })

  it('lets VITE_API_URL override both URLs', async () => {
    vi.stubEnv('VITE_API_URL', 'https://darts.example')
    const { API_BASE, WS_BASE } = await loadClient()
    expect(API_BASE).toBe('https://darts.example')
    expect(WS_BASE).toBe('wss://darts.example')
  })
})
