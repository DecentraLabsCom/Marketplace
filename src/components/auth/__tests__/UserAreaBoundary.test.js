import { render, screen, fireEvent } from '@testing-library/react'
import UserAreaBoundary from '../UserAreaBoundary'

test('contains render errors, records only component names, and allows a clean retry', () => {
  const logged = jest.spyOn(console, 'error').mockImplementation(() => {})
  let broken = true
  function BookingList() {
    if (broken) throw new TypeError('private user@example.edu')
    return <p>Reservations</p>
  }
  try {
    render(<UserAreaBoundary area="dashboard"><BookingList /></UserAreaBoundary>)
    expect(screen.getByRole('alert')).toHaveTextContent(/dashboard/)
    const report = logged.mock.calls.find(([message]) => message === '[Marketplace] Render failed')
    expect(report[1]).toMatchObject({ area: 'dashboard', components: expect.arrayContaining(['BookingList']) })
    expect(JSON.stringify(report)).not.toMatch(/private|user@|localhost|webpack/)
    broken = false
    fireEvent.click(screen.getByRole('button', { name: /try again/i }))
    expect(screen.getByText('Reservations')).toBeInTheDocument()
  } finally { logged.mockRestore() }
})
