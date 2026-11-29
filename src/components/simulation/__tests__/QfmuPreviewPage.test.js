import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createDigitalTwinAppClient } from '@decentralabs/digital-twin-app-protocol/client'
import { requestPreviewAccess } from '@/app/dev/fmuPreviewConnection'
import QfmuPreviewPage from '@/app/dev/qfmu/page'

jest.mock('@decentralabs/digital-twin-app-protocol/client', () => ({
  createDigitalTwinAppClient: jest.fn(),
}))
jest.mock('@/app/dev/fmuPreviewConnection', () => ({
  requestPreviewAccess: jest.fn(),
  requestPreviewConnection: jest.fn(),
}))
// The data table stays real. JSDOM does not provide the canvas used by the chart.
jest.mock('@/components/simulation/results/ResultsChart', () => () => null)

const metadata = {
  fmiVersion: '3.0',
  simulationType: 'CoSimulation',
  variables: {
    gain: { read: true, writeAt: ['initialization'] },
    u: { read: true, writeAt: ['runtime'] },
    y1: { read: true },
    y2: { read: true },
  },
  modelVariables: [
    { name: 'gain', type: 'Float64', causality: 'parameter', variability: 'fixed', start: 2 },
    { name: 'u', type: 'Float64', causality: 'input', start: 0 },
    { name: 'y1', type: 'Float64', causality: 'output' },
    { name: 'y2', type: 'Float64', causality: 'output' },
  ],
  fmiLsParameterPresets: [{ id: 'fast', name: 'Fast response', parameters: { gain: 9 } }],
  fmiLsExperiments: [{
    id: 'step', name: 'Step response', parameters: { gain: 4 },
    options: { startTime: 0, stopTime: 1, stepSize: 0.5 },
    inputSchedule: [{ time: 0, values: { u: 1 } }, { time: 0.5, values: { u: 2 } }],
  }],
}

beforeEach(() => jest.resetAllMocks())

test('a manual change overrides the selected experiment and partial samples stay aligned', async () => {
  const user = userEvent.setup()
  const run = jest.fn().mockResolvedValue(undefined)
  const dispose = jest.fn()
  const reportReady = jest.fn()
  createDigitalTwinAppClient.mockReturnValue({ run, dispose, reportReady })
  requestPreviewAccess.mockResolvedValue(metadata)
  const { unmount } = render(<QfmuPreviewPage />)

  await screen.findByRole('heading', { name: /Linear systems/ })
  await user.click(screen.getByRole('button', { name: 'Experiment' }))
  await user.click(await screen.findByRole('option', { name: /Step response/ }))
  await user.click(screen.getByRole('button', { name: 'Schedule changes (0)' }))
  const dialog = screen.getByRole('dialog')
  await user.click(within(dialog).getByRole('button', { name: 'Add change' }))
  fireEvent.change(within(dialog).getByRole('spinbutton', { name: 'u value' }), { target: { value: '5' } })
  await user.click(within(dialog).getByRole('button', { name: 'Close modal' }))
  await user.click(screen.getByRole('button', { name: 'Run model' }))

  expect(run).toHaveBeenCalledWith({
    parameters: { gain: 4 },
    options: expect.objectContaining({ startTime: 0, stopTime: 1, stepSize: 0.5 }),
    inputSchedule: [{ time: 0, values: { u: 1 } }, { time: 0.5, values: { u: 5 } }],
  })
  const events = createDigitalTwinAppClient.mock.calls[0][0]
  act(() => events.onSamples([{ time: 0, outputs: { y1: 8 } }]))
  act(() => events.onSamples([{ time: 0.5, outputs: { y1: 12, y2: 20 } }]))
  act(() => events.onResultsComplete({ state: 'completed', sampleCount: 2 }))
  expect(screen.getByText(/Simulation complete.*2 samples/)).toBeInTheDocument()
  const [, first, second] = within(screen.getByRole('table')).getAllByRole('row')
  expect(within(first).getAllByRole('cell').map((cell) => cell.textContent)).toEqual(['0', '8', ''])
  expect(within(second).getAllByRole('cell').map((cell) => cell.textContent)).toEqual(['0.5', '12', '20'])
  expect(screen.getByRole('button', { name: 'Run model' })).toBeEnabled()
  unmount()
  expect(dispose).toHaveBeenCalledTimes(1)
})

test('a failed metadata request never exposes an executable simulation form', async () => {
  createDigitalTwinAppClient.mockReturnValue({ run: jest.fn(), dispose: jest.fn(), reportReady: jest.fn() })
  requestPreviewAccess.mockRejectedValue(new Error('Provider not ready'))
  render(<QfmuPreviewPage />)
  expect(await screen.findByRole('alert')).toHaveTextContent('Provider not ready')
  expect(screen.queryByRole('button', { name: 'Run model' })).not.toBeInTheDocument()
})
