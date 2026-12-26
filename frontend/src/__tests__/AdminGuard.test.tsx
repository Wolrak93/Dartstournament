import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getAdminToken, lockAdmin, setAdminToken } from '../admin/adminAuth'
import AdminGuard from '../admin/AdminGuard'
import ChangePinDialog from '../admin/ChangePinDialog'
import { adminLogin, changeAdminPin, getAdminStatus, setFirstAdminPin } from '../api/client'

vi.mock('../api/client', () => ({
  getAdminStatus: vi.fn(),
  setFirstAdminPin: vi.fn(),
  adminLogin: vi.fn(),
  changeAdminPin: vi.fn(),
}))

function renderGuard(configured: boolean, unlocked: boolean) {
  vi.mocked(getAdminStatus).mockResolvedValue({ configured, unlocked })
  render(
    <MemoryRouter>
      <Routes>
        <Route element={<AdminGuard />}>
          <Route path="/" element={<p>Startseite</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
}

const pinField = () => screen.findByLabelText('Admin-PIN')

beforeEach(() => {
  vi.resetAllMocks()
  localStorage.clear()
})

describe('AdminGuard', () => {
  it('shows the page at once if the browser is unlocked', async () => {
    renderGuard(true, true)
    expect(await screen.findByText('Startseite')).toBeInTheDocument()
  })

  it('asks for the PIN and unlocks', async () => {
    vi.mocked(adminLogin).mockResolvedValue({ token: 'abc' })
    renderGuard(true, false)
    await userEvent.type(await pinField(), '24a68{Enter}')
    expect(adminLogin).toHaveBeenCalledExactlyOnceWith('2468')
    expect(await screen.findByText('Startseite')).toBeInTheDocument()
    expect(getAdminToken()).toBe('abc')
  })

  it('stays locked after a wrong PIN and shows the reason', async () => {
    vi.mocked(adminLogin).mockRejectedValue(new Error('Die PIN ist falsch.'))
    renderGuard(true, false)
    await userEvent.type(await pinField(), '0000{Enter}')
    expect(await screen.findByRole('alert')).toHaveTextContent('Die PIN ist falsch.')
    expect(await pinField()).toHaveValue('')
    expect(screen.queryByText('Startseite')).not.toBeInTheDocument()
  })

  it('lets the first visitor set the PIN, typed twice', async () => {
    vi.mocked(setFirstAdminPin).mockResolvedValue({ token: 'abc' })
    renderGuard(false, false)
    await userEvent.type(await pinField(), '2468')
    await userEvent.type(screen.getByLabelText('Admin-PIN wiederholen'), '2469{Enter}')
    expect(screen.getByRole('alert')).toHaveTextContent('stimmen nicht überein')
    expect(setFirstAdminPin).not.toHaveBeenCalled()

    await userEvent.type(screen.getByLabelText('Admin-PIN wiederholen'), '{Backspace}8{Enter}')
    expect(setFirstAdminPin).toHaveBeenCalledExactlyOnceWith('2468')
    expect(await screen.findByText('Startseite')).toBeInTheDocument()
  })

  it('asks for the PIN again as soon as the page is locked', async () => {
    setAdminToken('abc')
    renderGuard(true, true)
    await screen.findByText('Startseite')
    act(() => lockAdmin())
    expect(await pinField()).toBeInTheDocument()
    expect(screen.queryByText('Startseite')).not.toBeInTheDocument()
    expect(getAdminToken()).toBeNull()
  })

  it('says that the server is missing', async () => {
    vi.mocked(getAdminStatus).mockRejectedValue(new Error('Failed to fetch'))
    render(
      <MemoryRouter>
        <AdminGuard />
      </MemoryRouter>,
    )
    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to fetch')
  })
})

describe('ChangePinDialog', () => {
  const fill = async (current: string, pin: string, repeated: string) => {
    for (const [label, value] of [
      ['Bisherige PIN', current],
      ['Neue PIN', pin],
      ['Neue PIN wiederholen', repeated],
    ]) {
      await userEvent.clear(screen.getByLabelText(label))
      await userEvent.type(screen.getByLabelText(label), value)
    }
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }))
  }

  it('changes the PIN and keeps this browser unlocked', async () => {
    vi.mocked(changeAdminPin).mockResolvedValue({ token: 'new' })
    const onClose = vi.fn()
    render(<ChangePinDialog onClose={onClose} />)
    await fill('1234', '5678', '5679')
    expect(screen.getByRole('alert')).toHaveTextContent('stimmen nicht überein')
    await fill('1234', '567', '567')
    expect(screen.getByRole('alert')).toHaveTextContent('4 bis 8 Ziffern')
    expect(changeAdminPin).not.toHaveBeenCalled()

    await fill('1234', '5678', '5678')
    expect(changeAdminPin).toHaveBeenCalledExactlyOnceWith('1234', '5678')
    expect(getAdminToken()).toBe('new')
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('stays open if the old PIN is wrong', async () => {
    vi.mocked(changeAdminPin).mockRejectedValue(new Error('Die PIN ist falsch.'))
    const onClose = vi.fn()
    render(<ChangePinDialog onClose={onClose} />)
    await fill('0000', '5678', '5678')
    expect(await screen.findByRole('alert')).toHaveTextContent('Die PIN ist falsch.')
    expect(onClose).not.toHaveBeenCalled()
  })
})
