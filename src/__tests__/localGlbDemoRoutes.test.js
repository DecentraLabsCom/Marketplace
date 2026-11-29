/** @jest-environment node */

import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'
import { requestLocalGateway } from '@/app/api/dev/smart-warehouse/_local'
import { GET, POST } from '@/app/api/dev/glb-demo/[demo]/[...resource]/route'

jest.mock('@/app/api/dev/smart-warehouse/_local', () => ({
  ...jest.requireActual('@/app/api/dev/smart-warehouse/_local'),
  requestLocalGateway: jest.fn(),
}))

const accessKey = 'local-demos/into-cps-water-tank/linux64/singlewatertank-20sim.fmu'
const localLabId = `local_demo_${createHash('sha256').update(accessKey).digest('hex').slice(0, 24)}`
const sceneBytes = Buffer.from('water tank scene fixture')
const digest = createHash('sha256').update(sceneBytes).digest('hex')
const scenePath = `/digital-twin-scenes/${localLabId}/${digest}.glb`

const metadata = {
  labId: localLabId,
  fmiVersion: '3.0',
  simulationType: 'CoSimulation',
  defaultStartTime: 0,
  defaultStopTime: 2,
  defaultStepSize: 0.2,
  fmuState: { getAndSet: true, serialize: true },
  variables: {
    tuning: { read: true, writeAt: ['initialization'] },
    valve: { read: false, writeAt: ['runtime'] },
    level: { read: true },
    diagnostic: { read: false },
  },
  modelVariables: [
    { name: 'tuning', type: 'Float64', causality: 'parameter', variability: 'fixed' },
    { name: 'valve', type: 'Float64', causality: 'input', start: 135 },
    { name: 'level', type: 'Float64', causality: 'output' },
    { name: 'diagnostic', type: 'Int32', causality: 'output', start: 987 },
  ],
  visualAssets: [
    { url: 'https://other.example/remote.glb', contentType: 'model/gltf-binary', renderer: 'glb' },
    { url: scenePath, contentType: 'model/gltf-binary', renderer: 'glb' },
  ],
}

function gatewayResponse(chunks, statusCode = 200, contentType = 'application/json') {
  return Object.assign(Readable.from(chunks.map((chunk) => Buffer.from(chunk))), {
    statusCode, headers: { 'content-type': contentType },
  })
}

function sendMetadata(overrides = {}) {
  requestLocalGateway.mockResolvedValueOnce(gatewayResponse([JSON.stringify({ ...metadata, ...overrides })]))
}

function callGet(resource, options = {}) {
  const { demo = 'water-tank', headers, base = 'http://127.0.0.1:3000' } = options
  const request = new Request(`${base}/api/dev/glb-demo/${demo}/${resource.join('/')}`, { headers })
  return GET(request, { params: Promise.resolve({ demo, resource }) })
}

function callStream(body, headers = {}) {
  const request = new Request('http://127.0.0.1:3000/api/dev/glb-demo/water-tank/simulations/stream', {
    method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body),
  })
  return POST(request, { params: Promise.resolve({ demo: 'water-tank', resource: ['simulations', 'stream'] }) })
}

beforeEach(() => {
  jest.resetAllMocks()
  jest.replaceProperty(process.env, 'NODE_ENV', 'development')
})

afterEach(() => jest.restoreAllMocks())

test('projects authorized model fields, presets and experiments and resolves a digest-pinned scene URL', async () => {
  const preset = { id: 'preset-1', name: 'Fast fill', description: '', parameters: { tuning: 4 } }
  const experiment = {
    id: 'experiment-1-1', name: 'Fill', parameters: { tuning: 5 },
    options: { stopTime: 2 }, inputSchedule: [{ time: 0, values: { valve: 10 } }],
  }
  sendMetadata({
    fmiLsParameterPresets: [
      preset, { ...preset, id: 'invalid-id' },
      { ...preset, id: 'preset-2', parameters: { tuning: 4, diagnostic: 7 } },
    ],
    fmiLsExperiments: [experiment, {
      ...experiment, id: 'experiment-1-2', name: 'Invalid stimulus',
      inputSchedule: [{ time: 0, values: { diagnostic: 12 } }],
    }],
  })

  const response = await callGet(['model'])

  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toBe('no-store')
  const model = await response.json()
  expect(model.sceneUrl).toBe(`/api/dev/glb-demo/water-tank/scene/${digest}.glb`)
  expect(model.outputVariables).toEqual(['level'])
  expect(Object.keys(model.variables)).toEqual(['tuning', 'valve', 'level'])
  expect(model.modelVariables).toEqual(metadata.modelVariables.slice(0, 3).map((variable) => (
    variable.name === 'valve' ? { name: 'valve', type: 'Float64', causality: 'input' } : variable
  )))
  expect(model.fmiLsParameterPresets).toEqual([preset])
  expect(model.fmiLsExperiments).toEqual([{ ...experiment, description: '' }])
  expect(model.defaultOptions).toEqual({ startTime: 0, stopTime: 2, stepSize: 0.2 })
  expect(requestLocalGateway).toHaveBeenCalledWith('/dev-fmu/access', expect.objectContaining({
    method: 'POST', body: JSON.stringify({ accessKey }),
  }))
})

test.each([
  [{ labId: 'local_demo_other' }, 503],
  [{ visualAssets: [{ renderer: 'glb', contentType: 'model/gltf-binary', url: '/digital-twin-scenes/other/unpinned.glb' }] }, 503],
  [{ fmuState: { getAndSet: true } }, 502],
  [{ fmiLsParameterPresets: { unexpected: true } }, 502],
])('rejects inconsistent AAS and access metadata %#', async (overrides, expectedStatus) => {
  sendMetadata(overrides)
  const response = await callGet(['model'])
  expect(response.status).toBe(expectedStatus)
  expect(response.headers.get('cache-control')).toBe('no-store')
  expect(await response.json()).not.toHaveProperty('sceneUrl')
})

test('the immutable scene endpoint verifies the bytes and uses one correctly scoped upstream request', async () => {
  requestLocalGateway.mockResolvedValueOnce(gatewayResponse([
    sceneBytes.subarray(0, 8), sceneBytes.subarray(8),
  ], 200, 'model/gltf-binary; charset=binary'))

  const response = await callGet(['scene', `${digest}.glb`])

  expect(response.status).toBe(200)
  expect(Buffer.from(await response.arrayBuffer())).toEqual(sceneBytes)
  expect(response.headers.get('content-type')).toBe('model/gltf-binary')
  expect(response.headers.get('cache-control')).toContain('immutable')
  expect(response.headers.get('x-content-type-options')).toBe('nosniff')
  expect(requestLocalGateway).toHaveBeenCalledTimes(1)
  expect(requestLocalGateway).toHaveBeenCalledWith(scenePath, expect.objectContaining({ signal: expect.any(AbortSignal) }))
})

test.each([
  [502, sceneBytes, 404, 'model/gltf-binary', 'is unavailable'],
  [502, sceneBytes, 200, 'text/html', 'invalid GLB scene'],
  [502, 'different content', 200, 'model/gltf-binary', 'failed its integrity check'],
])('scene errors report a useful cause without caching the failure %#', async (status, bytes, upstreamStatus, type, message) => {
  requestLocalGateway.mockResolvedValueOnce(gatewayResponse([bytes], upstreamStatus, type))
  const response = await callGet(['scene', `${digest}.glb`])
  expect(response.status).toBe(status)
  expect(response.headers.get('cache-control')).toBe('no-store')
  expect((await response.json()).error).toContain(message)
})

test('disabled preview, cross-origin preview and non-content-addressed scenes cause no Gateway calls', async () => {
  expect((await callGet(['model'], { headers: { origin: 'https://other.example' } })).status).toBe(404)
  expect((await callGet(['scene', 'water-tank.glb'])).status).toBe(404)
  expect((await callGet(['model'], { demo: 'missing' })).status).toBe(404)
  expect((await callGet(['model'], { base: 'https://other.example' })).status).toBe(404)
  jest.replaceProperty(process.env, 'NODE_ENV', 'production')
  expect((await callGet(['model'])).status).toBe(404)
  expect(requestLocalGateway).not.toHaveBeenCalled()
})

test('streams the authorized output with bounded sampling and forwards state and runtime inputs', async () => {
  const events = ['{"type":"sim.step","time":1,"outputs":{"level":7}}\n', '{"type":"sim.done","time":12001}\n']
  sendMetadata()
  requestLocalGateway.mockResolvedValueOnce(gatewayResponse(events, 200, 'application/x-ndjson'))
  const checkpoint = { checkpointId: 'opaque-test-state' }
  const inputSchedule = [{ time: 2, values: { valve: 12 } }]

  const response = await callStream({
    options: { startTime: '1', stopTime: '12001', stepSize: '1' },
    checkpoint, captureFmuState: true, inputSchedule,
  })

  expect(response.status).toBe(200)
  expect(response.headers.get('content-type')).toBe('application/x-ndjson')
  expect(await response.text()).toBe(events.join(''))
  const [, [path, submission]] = requestLocalGateway.mock.calls
  expect(path).toBe('/dev-fmu/simulations/stream')
  expect(submission.headers).toEqual({ 'X-FMU-Access-Key': accessKey })
  expect(JSON.parse(submission.body)).toEqual({
    parameters: {}, checkpoint, captureFmuState: true, inputSchedule,
    options: { startTime: 1, stopTime: 12001, stepSize: 1, outputSampleEverySteps: 3, outputVariables: ['level'] },
  })
})

test.each([
  [{ parameters: { valve: 12 } }, 'parameters'],
  [{ inputSchedule: [{ time: 1, values: { tuning: 5 } }] }, 'invalid event'],
  [{ inputSchedule: [{ time: 2, values: { valve: 5 } }] }, 'invalid event'],
])('does not open a stream when a requested write is disallowed %#', async (payload, error) => {
  sendMetadata()
  const response = await callStream({ options: { startTime: 0, stopTime: 2, stepSize: 1 }, ...payload })
  expect(response.status).toBe(400)
  expect((await response.json()).error).toContain(error)
  expect(requestLocalGateway.mock.calls.map(([path]) => path)).toEqual(['/dev-fmu/access'])
})

test.each([
  ['{', {}, 400, 'not valid JSON'],
  [{ options: {} }, { 'content-length': '30000000' }, 413, 'too large'],
  [{ checkpoint: [] }, {}, 400, 'checkpoint is invalid'],
  [{ checkpoint: { token: 'x'.repeat(4096) } }, {}, 400, 'checkpoint is too large'],
  [{ captureFmuState: 'true' }, {}, 400, 'capture option is invalid'],
  [{ options: { startTime: 0, stopTime: 1, stepSize: '1e-17' } }, {}, 400, 'time interval is invalid'],
])('invalid stream envelope fails before any Gateway request %#', async (body, headers, status, detail) => {
  const response = await callStream(body, headers)
  expect(response.status).toBe(status)
  expect((await response.json()).error).toContain(detail)
  expect(requestLocalGateway).not.toHaveBeenCalled()
})
