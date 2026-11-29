import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { postFmuSimulationStream } from '@decentralabs/digital-twin-app-protocol/fmu-client'
import { requestPreviewConnection } from '@/app/dev/fmuPreviewConnection'
import LocalGlbDemoPreview from '../digital-twin/LocalGlbDemoPreview'

// Inspect the samples passed to the scene without requiring WebGL in JSDOM.
jest.mock('../digital-twin/DigitalTwinViewer', () => ({
  __esModule: true,
  default: ({ results }) => <output aria-label="Scene data">{JSON.stringify(results)}</output>,
}))
jest.mock('@decentralabs/digital-twin-app-protocol/fmu-client', () => ({
  postFmuSimulationStream: jest.fn(),
}))
jest.mock('@/app/dev/fmuPreviewConnection', () => ({
  requestPreviewConnection: jest.fn(),
}))

const metadata = {
  fmiVersion: '3.0',
  simulationType: 'CoSimulation',
  sceneUrl: '/test/water-tank.glb',
  fmuState: { getAndSet: true, serialize: true },
  defaultOptions: { startTime: 0, stopTime: 2, stepSize: 0.5 },
  variables: {
    gain: { read: true, writeAt: ['initialization'] },
    valve: { read: true, writeAt: ['initialization', 'runtime'] },
    level: { read: true },
    flow: { read: true },
  },
  modelVariables: [
    { name: 'gain', type: 'Float64', causality: 'parameter', variability: 'fixed', start: 2 },
    { name: 'valve', type: 'Float64', causality: 'input', start: 0 },
    { name: 'level', type: 'Float64', causality: 'output' },
    { name: 'flow', type: 'Float64', causality: 'output' },
  ],
  fmiLsExperiments: [
    {
      id: 'fill', name: 'Fill tank', parameters: { gain: 3 },
      options: { startTime: 0, stopTime: 1, stepSize: 0.5 },
      inputSchedule: [{ time: 0.5, values: { valve: 4 } }],
    },
    {
      id: 'observe', name: 'Observe tank', parameters: {},
      options: { startTime: 0, stopTime: 2, stepSize: 0.5 },
    },
  ],
}

function simulationStream(events, splitAt) {
  const payload = events.map((event) => JSON.stringify(event)).join('\n')
  const chunks = splitAt ? [payload.slice(0, splitAt), payload.slice(splitAt)] : [payload]
  const reader = {
    read: jest.fn().mockResolvedValue({ done: true }),
    releaseLock: jest.fn(),
    cancel: jest.fn().mockResolvedValue(undefined),
  }
  for (const chunk of chunks) {
    reader.read.mockResolvedValueOnce({ done: false, value: new TextEncoder().encode(chunk) })
  }
  postFmuSimulationStream.mockResolvedValueOnce({ ok: true, body: { getReader: () => reader } })
  return reader
}

const sceneData = () => JSON.parse(screen.getByLabelText('Scene data').textContent)

async function selectExperiment(user, name) {
  await user.click(screen.getByRole('button', { name: /^Experiment(?:$|:)/ }))
  await user.click(await screen.findByRole('option', { name }))
}

async function openBatchDemo(user) {
  render(<LocalGlbDemoPreview demo="water-tank" />)
  const mode = await screen.findByRole('combobox', { name: 'Execution mode' })
  await user.selectOptions(mode, 'batch')
}

beforeEach(() => {
  jest.resetAllMocks()
  jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true, json: async () => metadata })
  requestPreviewConnection.mockResolvedValue({ accessToken: 'test-session' })
})

afterEach(() => jest.restoreAllMocks())

test('a saved GLB run restores the last scene sample and resumes using the checkpoint', async () => {
  const user = userEvent.setup()
  const now = Math.floor(Date.now() / 1000)
  const checkpoint = {
    format: 'decentralabs-fmi-state-v1', checkpointId: 'a'.repeat(32), scope: 'b'.repeat(64),
    signature: 'c'.repeat(64), createdAt: now, expiresAt: now + 60,
  }
  const reader = simulationStream([
    { type: 'sim.step', time: 0, outputs: { level: 0 } },
    { type: 'sim.step', time: 0.5, outputs: { level: 2, flow: 4 }, eventOccurred: true },
    { type: 'sim.step', time: 1, outputs: { level: 4 } },
    { type: 'sim.done', time: 1, checkpoint },
  ], 23)
  await openBatchDemo(user)
  await selectExperiment(user, /Fill tank/)
  await user.click(screen.getByRole('button', { name: 'Run model' }))

  await waitFor(() => expect(sceneData().time).toEqual([0, 0.5, 1]))
  expect(sceneData()).toEqual({
    time: [0, 0.5, 1],
    outputs: { level: [0, 2, 4], flow: [null, 4, null] },
    inputs: expect.objectContaining({ valve: [0, 4, 4] }),
    discontinuities: [false, true, false],
  })
  expect(reader.releaseLock).toHaveBeenCalledTimes(1)
  expect(reader.cancel).not.toHaveBeenCalled()
  expect(postFmuSimulationStream.mock.calls[0][1]).toEqual(expect.objectContaining({
    parameters: { gain: 3 }, captureFmuState: true,
    inputSchedule: [{ time: 0.5, values: { valve: 4 } }],
  }))

  await user.click(screen.getByRole('button', { name: 'Save' }))
  await selectExperiment(user, /Observe tank/)
  await user.click(screen.getByRole('button', { name: 'Load' }))
  expect(screen.getByRole('button', { name: 'Load' })).toHaveAttribute('aria-pressed', 'true')
  expect(sceneData()).toMatchObject({ time: [1], outputs: { level: [4] } })

  simulationStream([
    { type: 'sim.step', time: 1.5, outputs: { level: 6 } },
    { type: 'sim.done', time: 2 },
  ])
  await user.click(screen.getByRole('button', { name: 'Run model' }))
  await waitFor(() => expect(sceneData().time).toEqual([1.5]))
  expect(postFmuSimulationStream.mock.calls[1][1]).toEqual({
    checkpoint, parameters: {}, captureFmuState: true,
    options: expect.objectContaining({ startTime: 1, stopTime: 2 }),
  })
  expect(sceneData().inputs.valve).toEqual([4])
  await user.click(screen.getByRole('button', { name: 'Clear' }))
  expect(screen.getByRole('button', { name: 'Load' })).toHaveAttribute('aria-disabled', 'true')
})

test('a dropped batch stream cancels its reader and allows a clean retry', async () => {
  const user = userEvent.setup()
  const interruptedReader = simulationStream([{ type: 'sim.step', time: 0.5, outputs: { level: 99 } }])
  await openBatchDemo(user)
  await selectExperiment(user, /Fill tank/)
  await user.click(screen.getByRole('button', { name: 'Run model' }))

  expect(await screen.findByRole('alert')).toHaveTextContent('ended before the Executor marked it complete')
  expect(sceneData()).toMatchObject({ time: [], outputs: {} })
  expect(interruptedReader.cancel).toHaveBeenCalledTimes(1)
  expect(interruptedReader.releaseLock).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('button', { name: 'Save' })).toHaveAttribute('aria-disabled', 'true')

  simulationStream([
    { type: 'sim.step', time: 0.5, outputs: { level: 2 } },
    { type: 'sim.done', time: 1 },
  ])
  await user.click(screen.getByRole('button', { name: 'Run model' }))
  await waitFor(() => expect(sceneData()).toMatchObject({ time: [0.5], outputs: { level: [2] } }))
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})
