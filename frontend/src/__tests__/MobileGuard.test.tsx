import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { claimReferee } from '../api/client'
import { isLoggedIn, setToken } from '../mobile/mobileAuth'
import MobileGuard from '../mobile/MobileGuard'
import SpielePage from '../mobile/screens/SpielePage'

const refuse = (status: number) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ detail: 'Nein.' }), { status })),
  )

function renderGuard(page = <p>Protected Content</p>) {
  render(
    <MemoryRouter initialEntries={['/mobile']}>
      <Routes>
        <Route path="/mobile/login" element={<p>Login Page</p>} />
        <Route element={<MobileGuard />}>
          <Route path="/mobile" element={page} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
}

describe('MobileGuard', () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => vi.unstubAllGlobals())

  it('redirects to /mobile/login when not logged in', () => {
    renderGuard()
    expect(screen.getByText('Login Page')).toBeInTheDocument()
    expect(screen.queryByText('Protected Content')).not.toBeInTheDocument()
  })

  it('renders child route when logged in', () => {
    setToken('valid')
    renderGuard()
    expect(screen.getByText('Protected Content')).toBeInTheDocument()
    expect(screen.queryByText('Login Page')).not.toBeInTheDocument()
  })

  it('leads to the login page if the login has expired when a page is loaded', async () => {
    setToken('expired', 5, 'Lars')
    refuse(401)
    renderGuard(<SpielePage />)
    expect(await screen.findByText('Login Page')).toBeInTheDocument()
    expect(isLoggedIn()).toBe(false)
  })

  it('leads to the login page if the login expires while a page is open', async () => {
    setToken('expired', 5, 'Lars')
    refuse(401)
    renderGuard(
      <button type="button" onClick={() => void claimReferee(3).catch(() => {})}>
        Schiedsrichter
      </button>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Schiedsrichter' }))
    expect(await screen.findByText('Login Page')).toBeInTheDocument()
  })

  it('stays on the page with a retry if the server has a problem', async () => {
    setToken('valid')
    refuse(502)
    renderGuard(<SpielePage />)
    expect(await screen.findByRole('button', { name: 'Erneut versuchen' })).toBeInTheDocument()
    expect(isLoggedIn()).toBe(true)
  })
})
