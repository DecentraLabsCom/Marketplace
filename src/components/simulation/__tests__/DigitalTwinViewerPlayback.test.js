import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import DigitalTwinViewer from '../digital-twin/DigitalTwinViewer'

let mockCanvasProps

jest.mock('../digital-twin/DigitalTwinCanvas', () => {
  const { useEffect } = jest.requireActual('react')
  return {
    __esModule: true,
    default: function CanvasTestDouble(props) {
      mockCanvasProps = props
      useEffect(() => props.onStatus('ready'), [props.onStatus])
      return null
    },
  }
})

// The graph editor and its panels stay real. JSDOM does not provide chart rendering.
jest.mock('../digital-twin/SimulationLineChart', () => ({ graph }) => (
  <output aria-label={`Axes for ${graph.name}`}>
    {JSON.stringify({ x: graph.xVariable, y: graph.yVariables })}
  </output>
))

const viewer = {
  sceneUrl: '/test/plant.glb',
  title: 'Plant',
  timeUnit: 's',
  modelVariables: [
    { name: 'level', type: 'Float64', causality: 'output', variability: 'continuous', unit: 'm' },
    { name: 'position', type: 'Float64', causality: 'output', variability: 'continuous', dimensions: [2] },
    { name: 'pump', type: 'Boolean', causality: 'output', variability: 'discrete' },
  ],
  results: {
    time: [0, 2, 4],
    outputs: { level: [0, 8, 80], position: [[0, 10], [8, 6], [99, 98]], pump: [false, true, false] },
    sampleMetadata: [{ sequence: 4 }, { sequence: 5 }, { sequence: 6, eventOccurred: true, earlyReturn: true }],
    sampleIndexOffset: 100,
  },
}

afterEach(() => jest.restoreAllMocks())

test('replay interpolates continuous scalars and vectors and stops at the pre-event value until the event', async () => {
  const user = userEvent.setup()
  let nextFrame
  jest.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    nextFrame = callback
    return 1
  })
  const cancelFrame = jest.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
  render(<DigitalTwinViewer {...viewer} />)
  await screen.findByText('Scene ready')

  expect(screen.getByRole('slider', { name: 'Digital twin simulation timeline' }))
    .toHaveAttribute('aria-valuetext', '4.00 s')
  await user.click(screen.getByRole('button', { name: 'Replay simulation' }))
  act(() => nextFrame(1000))
  act(() => nextFrame(2000))
  expect(mockCanvasProps.animatedValuesRef.current).toEqual({ level: 4, position: [4, 8], pump: false })
  act(() => nextFrame(4000))
  expect(mockCanvasProps.animatedValuesRef.current).toEqual({ level: 8, position: [8, 6], pump: true })
  act(() => nextFrame(5000))
  expect(mockCanvasProps.animatedValuesRef.current).toEqual({ level: 80, position: [99, 98], pump: false })
  expect(screen.getByRole('button', { name: 'Replay simulation' })).toBeEnabled()
  expect(cancelFrame).toHaveBeenCalled()

  const timeline = screen.getByRole('slider', { name: 'Digital twin simulation timeline' })
  fireEvent.change(timeline, { target: { value: '0' } })
  expect(mockCanvasProps.values.level).toBe(0)
  await user.click(screen.getByRole('button', { name: 'FMI event, early return at 4.00 s' }))
  expect(mockCanvasProps.values.level).toBe(80)
})

test('a live scene reports the displayed sample with its global offset and keeps pinned indicators visible', async () => {
  const user = userEvent.setup()
  const onDisplayedSampleChange = jest.fn()
  const streamingResultsRef = { current: {
    time: [31, 32], outputs: { level: [21, 22] }, sampleIndexOffset: 830,
    sampleMetadata: [{ sequence: 41 }, { sequence: 44 }],
  } }
  render(<DigitalTwinViewer {...viewer} isRunning followLatest
    streamingResultsRef={streamingResultsRef} onDisplayedSampleChange={onDisplayedSampleChange} />)
  await screen.findByText('Live simulation')

  expect(mockCanvasProps).toEqual(expect.objectContaining({
    sampleIndex: 1, sampleSequence: 44, sampleOrdinal: 831, values: { level: 22 },
  }))
  act(() => mockCanvasProps.onSampleRendered(1, 250))
  expect(onDisplayedSampleChange).toHaveBeenCalledWith(831, 250)
  expect(screen.getByRole('slider', { name: 'Digital twin simulation timeline' })).toBeDisabled()
  expect(screen.queryByRole('button', { name: 'Replay simulation' })).not.toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'Pin level indicator' }))
  await user.click(screen.getByRole('button', { name: 'Minimize controls panel' }))
  const indicators = screen.getByRole('region', { name: 'Pinned live output indicators' })
  expect(within(indicators).getByText('22')).toBeVisible()
  expect(within(indicators).getByText('m')).toBeVisible()
  await user.click(within(indicators).getByRole('button', { name: 'Unpin level indicator' }))
  expect(screen.queryByRole('region', { name: 'Pinned live output indicators' })).not.toBeInTheDocument()
})

test('graph edits survive pagination and deleting the last graph on a page returns to an existing page', async () => {
  const user = userEvent.setup()
  render(<DigitalTwinViewer {...viewer} />)
  await user.click(screen.getByRole('button', { name: 'Configure simulation graphs' }))
  const editor = within(screen.getByRole('dialog'))
  await user.click(editor.getByRole('button', { name: 'Add graph' }))
  await user.click(editor.getByRole('button', { name: 'Add graph' }))
  await user.click(editor.getByRole('button', { name: 'Add graph' }))
  await user.clear(editor.getByRole('textbox', { name: 'Graph name' }))
  await user.type(editor.getByRole('textbox', { name: 'Graph name' }), 'Pump vs level')
  await user.selectOptions(editor.getByRole('combobox', { name: 'X axis' }), 'level')
  await user.click(editor.getByRole('checkbox', { name: /^level/ }))
  await user.click(editor.getByRole('checkbox', { name: /^pump/ }))
  await user.click(editor.getByRole('button', { name: 'Save graph' }))

  const graphPanel = within(screen.getByRole('region', { name: 'Simulation graphs' }))
  expect(graphPanel.getAllByRole('heading').map((node) => node.textContent)).toEqual(['Graph 1', 'Graph 2'])
  await user.click(screen.getByRole('tab', { name: 'Show graph page 2' }))
  expect(graphPanel.getByRole('heading', { name: 'Pump vs level' })).toBeVisible()
  expect(JSON.parse(graphPanel.getByLabelText('Axes for Pump vs level').textContent))
    .toEqual({ x: 'level', y: ['pump'] })
  await user.click(graphPanel.getByRole('button', { name: 'Delete Pump vs level' }))

  expect(screen.queryByRole('tablist', { name: 'Graph pages' })).not.toBeInTheDocument()
  expect(graphPanel.getAllByRole('heading').map((node) => node.textContent)).toEqual(['Graph 1', 'Graph 2'])
})
