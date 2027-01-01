import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'
import { FakeWebSocket } from './__tests__/fakeCamera'

// The entry of a visit always connects to the cameras.
globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket

afterEach(() => {
  cleanup()
  FakeWebSocket.instances = []
})
