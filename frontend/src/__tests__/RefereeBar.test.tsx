import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { endRefereeRole } from '../api/client'
import RefereeBar from '../components/RefereeBar'

vi.mock('../api/client', () => ({ endRefereeRole: vi.fn() }))

describe('RefereeBar', () => {
  beforeEach(() => vi.resetAllMocks())

  it('names the referee and takes over the entry', async () => {
    vi.mocked(endRefereeRole).mockResolvedValue()
    const onReleased = vi.fn()
    render(<RefereeBar matchId={5} refereeName="Lena" onReleased={onReleased} />)
    expect(screen.getByText('Schiedsrichter: Lena')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Eingabe übernehmen' }))
    expect(endRefereeRole).toHaveBeenCalledWith(5)
    expect(onReleased).toHaveBeenCalledTimes(1)
  })

  it('shows an error and allows another try', async () => {
    vi.mocked(endRefereeRole).mockRejectedValue(new Error('offline'))
    const onReleased = vi.fn()
    render(<RefereeBar matchId={5} refereeName="Lena" onReleased={onReleased} />)
    await userEvent.click(screen.getByRole('button', { name: 'Eingabe übernehmen' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Das hat nicht geklappt.')
    expect(onReleased).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Eingabe übernehmen' })).toBeEnabled()
  })
})
