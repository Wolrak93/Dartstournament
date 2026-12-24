import { useState } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import DartFieldSelector from '../components/DartFieldSelector'

function Entry() {
  const [text, setText] = useState('0 in 0')
  return (
    <>
      <p>{text}</p>
      <DartFieldSelector
        onConfirm={() => undefined}
        onDartsChange={(total, count) => setText(`${total} in ${count}`)}
        disabled={false}
      />
    </>
  )
}

describe('DartFieldSelector', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('reports every change without updating the parent while rendering', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    render(<Entry />)
    const click = (name: string) => userEvent.click(screen.getByRole('button', { name }))

    await click('T20')
    await click('5')
    expect(screen.getByText('65 in 2')).toBeInTheDocument()
    await click('DEL') // the third slot is empty, so the second dart goes
    expect(screen.getByText('60 in 1')).toBeInTheDocument()
    await click('DEL')
    expect(screen.getByText('0 in 0')).toBeInTheDocument()
    expect(consoleError).not.toHaveBeenCalled()
  })
})
