import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { deleteThrowProfile, getThrowProfile, saveThrowProfile } from '../api/client'
import type { ThrowProfile } from '../api/types'
import ThrowProfileSection from '../mobile/throwProfile/ThrowProfileSection'
import { polar, SEGMENTS } from '../utils/dartboard'

vi.mock('../api/client', () => ({
  getThrowProfile: vi.fn(),
  saveThrowProfile: vi.fn(),
  deleteThrowProfile: vi.fn(),
}))

const PROFILE: ThrowProfile = { sigma: 25, strong_sigma: 12, strong_fields: ['D16', '20'] }

const renderSection = async () => {
  render(<ThrowProfileSection />)
  await screen.findByRole('slider')
}

const openTab = (name: string) => userEvent.click(screen.getByRole('tab', { name }))
const moveSlider = (value: number) =>
  fireEvent.change(screen.getByRole('slider'), { target: { value } })

/** Taps the board; it is drawn with 1 px per mm and the centre at 200/200. */
const tap = (radius: number, number: number) => {
  const board = screen.getByRole('img')
  board.getBoundingClientRect = () => new DOMRect(0, 0, 400, 400)
  const { x, y } = polar(radius, SEGMENTS.indexOf(number))
  fireEvent.click(board, { clientX: 200 + x, clientY: 200 + y })
}

const strongFields = () =>
  screen.queryAllByRole('listitem').map((item) => item.textContent?.replace(' ✕', ''))

describe('ThrowProfileSection', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getThrowProfile).mockResolvedValue(PROFILE)
    vi.mocked(saveThrowProfile).mockResolvedValue(undefined)
    vi.mocked(deleteThrowProfile).mockResolvedValue(undefined)
  })

  it('starts with default values if there is no profile', async () => {
    vi.mocked(getThrowProfile).mockResolvedValue(null)
    await renderSection()
    expect(screen.getByRole('slider')).toHaveValue('30')
    expect(screen.queryByText('Zurück zu Standard-Vorschlägen')).not.toBeInTheDocument()
    await openTab('Starke Felder')
    expect(screen.getByRole('slider')).toHaveValue('20')
    expect(screen.getByText('Noch kein starkes Feld gewählt.')).toBeInTheDocument()
  })

  it('explains the spread for the tapped target', async () => {
    await renderSection()
    expect(screen.getByText(/von 100 Würfen treffen T20/)).toBeInTheDocument()
    expect(screen.getByText(/Average auf T20: etwa 4\d/)).toBeInTheDocument()
    tap(135, 19)
    expect(screen.getByText(/von 100 Würfen treffen die einfache 19/)).toBeInTheDocument()
    tap(5, 20)
    expect(screen.getByText(/von 100 Würfen treffen Bull/)).toBeInTheDocument()
  })

  it('marks and removes strong fields', async () => {
    await renderSection()
    await openTab('Starke Felder')
    expect(strongFields()).toEqual(['D16', '20'])
    expect(screen.getByText(/treffen D16/)).toBeInTheDocument()

    tap(103, 19)
    expect(strongFields()).toEqual(['D16', '20', 'T19'])
    // The first tap on a marked field shows it, the second one removes it.
    tap(166, 16)
    expect(strongFields()).toEqual(['D16', '20', 'T19'])
    tap(166, 16)
    expect(strongFields()).toEqual(['20', 'T19'])
    await userEvent.click(screen.getByRole('button', { name: '20 entfernen' }))
    expect(strongFields()).toEqual(['T19'])
  })

  it('does not mark fields in the tab for normal fields', async () => {
    await renderSection()
    tap(103, 19)
    await openTab('Starke Felder')
    expect(strongFields()).toEqual(['D16', '20'])
  })

  it('never makes strong fields less accurate than normal ones', async () => {
    await renderSection()
    moveSlider(11)
    await openTab('Starke Felder')
    expect(screen.getByRole('slider')).toHaveValue('11')
    moveSlider(40)
    expect(screen.getByRole('slider')).toHaveValue('11')
  })

  it('saves the profile', async () => {
    await renderSection()
    moveSlider(35)
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    expect(saveThrowProfile).toHaveBeenCalledWith({ ...PROFILE, sigma: 35 })
    expect(await screen.findByRole('status')).toHaveTextContent('Gespeichert')
    moveSlider(36)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('blocks the button while saving', async () => {
    vi.mocked(saveThrowProfile).mockReturnValue(new Promise(() => undefined))
    await renderSection()
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    expect(screen.getByRole('button', { name: 'Wird berechnet…' })).toBeDisabled()
  })

  it('keeps the input if saving fails', async () => {
    vi.mocked(saveThrowProfile).mockRejectedValue(new Error('Kein Netz'))
    await renderSection()
    moveSlider(35)
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Kein Netz')
    expect(screen.getByRole('slider')).toHaveValue('35')
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeEnabled()
  })

  it('deletes the profile after a confirmation', async () => {
    await renderSection()
    await userEvent.click(screen.getByRole('button', { name: 'Zurück zu Standard-Vorschlägen' }))
    expect(deleteThrowProfile).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Ja, löschen' }))
    expect(deleteThrowProfile).toHaveBeenCalledOnce()
    expect(await screen.findByRole('status')).toHaveTextContent('Standard-Vorschläge')
    expect(screen.getByRole('slider')).toHaveValue('30')
    expect(
      screen.queryByRole('button', { name: 'Zurück zu Standard-Vorschlägen' }),
    ).not.toBeInTheDocument()
  })

  it('offers a second attempt if loading fails', async () => {
    vi.mocked(getThrowProfile).mockRejectedValueOnce(new Error('offline'))
    render(<ThrowProfileSection />)
    await userEvent.click(await screen.findByRole('button', { name: 'Erneut versuchen' }))
    expect(await screen.findByRole('slider')).toHaveValue('25')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
