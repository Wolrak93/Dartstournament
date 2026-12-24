import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import RefereeBar from '../components/RefereeBar'

describe('RefereeBar', () => {
  it('names the referee and takes over the entry', async () => {
    const onTakeOver = vi.fn().mockResolvedValue(undefined)
    const onReleased = vi.fn()
    render(<RefereeBar refereeName="Lena" onTakeOver={onTakeOver} onReleased={onReleased} />)
    expect(screen.getByText('Schiedsrichter: Lena')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Eingabe übernehmen' }))
    expect(onTakeOver).toHaveBeenCalledTimes(1)
    expect(onReleased).toHaveBeenCalledTimes(1)
  })

  it('shows an error and allows another try', async () => {
    const onTakeOver = vi.fn().mockRejectedValue(new Error('offline'))
    const onReleased = vi.fn()
    render(<RefereeBar refereeName="Lena" onTakeOver={onTakeOver} onReleased={onReleased} />)
    await userEvent.click(screen.getByRole('button', { name: 'Eingabe übernehmen' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Das hat nicht geklappt.')
    expect(onReleased).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Eingabe übernehmen' })).toBeEnabled()
  })
})
