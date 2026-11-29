import { act, render, screen } from '@testing-library/react'
import * as THREE from 'three'
import DigitalTwinCanvas from '../digital-twin/DigitalTwinCanvas'

const mockLoadScene = jest.fn()
const mockDisposeRenderer = jest.fn()
const mockLoseContext = jest.fn()
const mockDisposeEnvironment = jest.fn()
const mockObserve = jest.fn()
const mockDisconnect = jest.fn()
const mockFrames = new Map()
let mockFrameId

// Keep scene geometry, transforms and raycasting real while replacing the
// browser-only renderer and the asynchronous asset fetch.
jest.mock('three', () => {
  const three = jest.requireActual('three')
  return {
    ...three,
    WebGLRenderer: function TestRenderer() {
      const domElement = document.createElement('canvas')
      Object.defineProperty(domElement, 'clientWidth', { value: 800 })
      domElement.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600 })
      return {
        domElement, shadowMap: {}, setPixelRatio: jest.fn(), setSize: jest.fn(),
        render: (scene, camera) => { scene.updateMatrixWorld(); camera.updateMatrixWorld() },
        dispose: mockDisposeRenderer, forceContextLoss: mockLoseContext,
      }
    },
    PMREMGenerator: function TestEnvironmentGenerator() {
      return { fromScene: () => ({ texture: new three.Texture(), dispose: mockDisposeEnvironment }), dispose: jest.fn() }
    },
  }
})

jest.mock('three/addons/loaders/GLTFLoader.js', () => ({
  GLTFLoader: function TestLoader() { return { load: mockLoadScene } },
}))

jest.mock('three/addons/environments/RoomEnvironment.js', () => ({
  RoomEnvironment: function TestEnvironment() { return { dispose: jest.fn() } },
}))

const modelVariables = [
  { name: 'shaftAngle', causality: 'output', type: 'Float64', description: 'Measured shaft angle', unit: 'rad' },
  { name: 'angleCommand', causality: 'input', type: 'Float64', min: -2, max: 2, start: 0.25 },
  { name: 'otherCommand', causality: 'input', type: 'Float64' },
  { name: 'warning', causality: 'output', type: 'Boolean' },
]

function createScene() {
  const scene = new THREE.Group()
  const shaft = new THREE.Mesh(new THREE.BoxGeometry(1, 0.8, 0.6), new THREE.MeshStandardMaterial())
  shaft.userData.fmiBindings = [
    { variable: 'shaftAngle', target: 'rotation.z' },
    { variable: 'angleCommand', target: 'rotation.z' },
    { variable: 'warning', target: 'material.color', trueColor: '#ff4400', falseColor: '#4488cc' },
  ]
  const conflicting = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), new THREE.MeshStandardMaterial())
  conflicting.position.x = 2
  conflicting.userData.fmiBindings = [
    { variable: 'angleCommand', target: 'position.x' }, { variable: 'otherCommand', target: 'position.x' },
    { variable: 'omittedFromPolicy', target: 'visible' },
  ]
  scene.add(shaft, conflicting)
  return { scene, shaft, conflicting }
}

function nextFrame() {
  const scheduled = [...mockFrames.values()]
  mockFrames.clear()
  act(() => scheduled.forEach((renderFrame) => renderFrame()))
}

function loadScene(scene) {
  const [url, loaded] = mockLoadScene.mock.calls.at(-1)
  expect(url).toBe('/scene.glb')
  act(() => loaded({ scene, animations: [] }))
}

function dispatchPointer(canvas, type, clientX, clientY) {
  const event = new MouseEvent(type, { bubbles: true, clientX, clientY, button: 0, cancelable: true })
  Object.defineProperty(event, 'pointerId', { value: 3 })
  canvas.dispatchEvent(event)
}

let originalResizeObserver

beforeEach(() => {
  jest.clearAllMocks()
  mockFrameId = 0
  mockFrames.clear()
  jest.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    const id = ++mockFrameId
    mockFrames.set(id, callback)
    return id
  })
  jest.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => { mockFrames.delete(id) })
  originalResizeObserver = global.ResizeObserver
  global.ResizeObserver = function TestResizeObserver() {
    return { observe: mockObserve, disconnect: mockDisconnect }
  }
})

afterEach(() => {
  global.ResizeObserver = originalResizeObserver
  jest.restoreAllMocks()
})

test('renders authorized values and disposes the scene when it is unmounted', () => {
  const { scene, shaft, conflicting } = createScene()
  const disposeGeometry = jest.spyOn(shaft.geometry, 'dispose')
  const disposeMaterial = jest.spyOn(shaft.material, 'dispose')
  const onStatus = jest.fn()
  const onSceneInputBindingsReady = jest.fn()
  const onSampleRendered = jest.fn()
  const animatedValuesRef = { current: { shaftAngle: 0.5, warning: false } }
  const props = { sceneUrl: '/scene.glb', modelVariables, onStatus, animatedValuesRef,
    values: { shaftAngle: 0.3, angleCommand: 0.25, warning: true }, onSceneInputBindingsReady, onSampleRendered }
  const { unmount, rerender } = render(<DigitalTwinCanvas {...props} sampleIndex={3} />)
  const canvas = screen.getByLabelText('Interactive 3D digital twin scene')

  expect(onStatus.mock.calls).toEqual([['loading']])
  loadScene(scene)
  nextFrame()
  expect(onStatus.mock.calls).toEqual([['loading'], ['ready']])
  expect(onSceneInputBindingsReady.mock.calls).toEqual([[[]], [['angleCommand']]])
  expect(shaft.rotation.z).toBeCloseTo(0.5)
  expect(shaft.material.color.getHexString()).toBe('4488cc')
  expect(conflicting.position.x).toBe(2)
  expect(onSampleRendered).toHaveBeenCalledTimes(1)
  expect(onSampleRendered).toHaveBeenCalledWith(3, expect.any(Number))

  animatedValuesRef.current = { shaftAngle: 0.9, warning: true }
  rerender(<DigitalTwinCanvas {...props} sampleIndex={4} />)
  nextFrame()
  nextFrame()
  expect(shaft.rotation.z).toBeCloseTo(0.9)
  expect(shaft.material.color.getHexString()).toBe('ff4400')
  expect(onSampleRendered.mock.calls.map(([index]) => index)).toEqual([3, 4])
  expect(mockLoadScene).toHaveBeenCalledTimes(1)

  unmount()
  expect(canvas).not.toBeInTheDocument()
  expect(mockFrames.size).toBe(0)
  for (const dispose of [disposeGeometry, disposeMaterial, mockDisconnect, mockDisposeRenderer,
    mockLoseContext, mockDisposeEnvironment]) {
    expect(dispose).toHaveBeenCalledTimes(1)
  }
})

test('a model arriving after unmount is disposed before it can become active', () => {
  const { scene, shaft } = createScene()
  const disposeGeometry = jest.spyOn(shaft.geometry, 'dispose')
  const onStatus = jest.fn()
  const { unmount } = render(<DigitalTwinCanvas sceneUrl="/scene.glb" modelVariables={modelVariables} onStatus={onStatus} />)
  unmount()
  loadScene(scene)
  expect(disposeGeometry).toHaveBeenCalledTimes(1)
  expect(onStatus.mock.calls).toEqual([['loading']])
})

test('a rotation gesture waits for the pause and holds its preview until a newer sample arrives', async () => {
  const { scene, shaft } = createScene()
  scene.remove(scene.children.find((child) => child !== shaft))
  const onInputChange = jest.fn()
  let completePause
  const paused = new Promise((resolve) => { completePause = resolve })
  const interaction = { ref: 'paused-run' }
  const onInputInteractionStart = jest.fn(() => paused)
  const onInputInteractionEnd = jest.fn().mockResolvedValue(undefined)
  const props = {
    sceneUrl: '/scene.glb', modelVariables, interactiveInputVariables: [modelVariables[1]],
    inputEditingEnabled: true, showInputMarkers: true, onInputChange, onInputInteractionStart, onInputInteractionEnd,
  }
  const { rerender } = render(<DigitalTwinCanvas {...props} values={{ shaftAngle: 0.4, angleCommand: 0.25 }}
    sampleIndex={2} sampleSequence={10} />)
  const canvas = screen.getByLabelText('Interactive 3D digital twin scene')
  loadScene(scene)
  nextFrame()

  dispatchPointer(canvas, 'pointerdown', 400, 300)
  dispatchPointer(canvas, 'pointermove', 480, 300)
  dispatchPointer(canvas, 'pointerup', 480, 300)
  expect(onInputInteractionStart).toHaveBeenCalledTimes(1)
  expect(onInputChange).not.toHaveBeenCalled()

  await act(async () => completePause(interaction))
  expect(onInputChange).toHaveBeenCalledTimes(1)
  expect(onInputChange).toHaveBeenCalledWith('angleCommand', expect.closeTo(0.25 + Math.PI / 5))
  expect(onInputInteractionEnd).toHaveBeenCalledWith({ inputInteraction: interaction, hasInputChange: true })
  nextFrame()
  expect(shaft.rotation.z).toBeCloseTo(0.4 + Math.PI / 5)

  rerender(<DigitalTwinCanvas {...props} values={{ shaftAngle: 0.72, angleCommand: 0.88 }}
    sampleIndex={3} sampleSequence={11} />)
  nextFrame()
  expect(shaft.rotation.z).toBeCloseTo(0.72)
})
