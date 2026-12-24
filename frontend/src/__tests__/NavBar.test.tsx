import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { expect, it } from 'vitest'
import NavBar from '../components/NavBar'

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
