import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import NavBar from '../components/NavBar'

let hasLightning = true
vi.mock('../contexts/TournamentContext', () => ({ useTournament: () => ({ hasLightning }) }))

it('leads back to the home page', async () => {
  render(
    <MemoryRouter initialEntries={['/standings']}>
      <Routes>
        <Route path="/" element={<p>Home</p>} />
        <Route path="/standings" element={<NavBar />} />
      </Routes>
    </MemoryRouter>,
  )
  const start = screen.getByRole('link', { name: 'Start' })
  expect(start).not.toHaveClass('nav-link--active')
  expect(screen.getByRole('link', { name: 'Vorrunde' })).toHaveClass('nav-link--active')
  await userEvent.click(start)
  expect(screen.getByText('Home')).toBeInTheDocument()
})

it.each([true, false])('links to the Lightning Round only if there is one (%s)', (value) => {
  hasLightning = value
  render(
    <MemoryRouter>
      <NavBar />
    </MemoryRouter>,
  )
  expect(screen.queryAllByRole('link', { name: 'Lightning' })).toHaveLength(value ? 1 : 0)
  expect(screen.getByRole('link', { name: 'KO Bracket' })).toBeInTheDocument()
})
