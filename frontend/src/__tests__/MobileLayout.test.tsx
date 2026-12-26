import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import MobileLayout from '../mobile/MobileLayout'
import LoginScreen from '../mobile/screens/LoginScreen'

vi.mock('../api/client', () => ({
  getPlayers: vi.fn().mockResolvedValue([
    { id: 1, name: 'Lars', photo_path: null, music_path: null, championship_count: 3, nickname: null, fun_fact: null, best_performance: null, has_pin: true, is_spectator: false },
  ]),
  mobileLogin: vi.fn(),
}))

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/mobile" element={<MobileLayout />}>
          <Route path="login" element={<LoginScreen />} />
          <Route index element={<p>Home content</p>} />
          <Route path="spiele" element={<p>Spiele content</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )

describe('MobileLayout', () => {
  it('shows the title only once on the login page', async () => {
    renderAt('/mobile/login')
    await screen.findByText('Lars')
    expect(screen.getAllByText(/backsberger open/i)).toHaveLength(1)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Backsberger Open')
  })

  it('shows the title without a home link on the home page', () => {
    renderAt('/mobile')
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Backsberger Open')
    expect(screen.queryByRole('link', { name: /home/i })).not.toBeInTheDocument()
  })

  it('links back to the home page from other pages', () => {
    renderAt('/mobile/spiele')
    expect(screen.getByRole('link', { name: /home/i })).toHaveAttribute('href', '/mobile')
  })
})
