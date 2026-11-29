import { Vector3 } from 'three';
import { createJaxonomyMotorScene } from '@/app/dev/jaxonomy-dc-motor/motorScene.js';
import { createMassSpringCanvas } from '@/app/dev/mass-spring-oscillator/springScene.js';

const mockRenderer = {
  setPixelRatio: jest.fn(),
  setSize: jest.fn(),
  render: jest.fn(),
  dispose: jest.fn(),
};

jest.mock('three', () => ({
  ...jest.requireActual('three'),
  WebGLRenderer: function HeadlessRenderer() {
    return { ...mockRenderer, domElement: document.createElement('canvas'), shadowMap: {} };
  },
}));

let container;
let size;
let resize;
let disconnect;
let view;
let previousObserver;

beforeEach(() => {
  jest.clearAllMocks();
  size = { width: 800, height: 400 };
  container = document.createElement('div');
  Object.defineProperties(container, {
    clientWidth: { get: () => size.width },
    clientHeight: { get: () => size.height },
  });
  container.getBoundingClientRect = () => ({ ...size });
  document.body.append(container);
  disconnect = jest.fn();
  previousObserver = global.ResizeObserver;
  global.ResizeObserver = class Observer {
    constructor(callback) {
      resize = callback;
    }

    observe() {}

    disconnect() { disconnect(); }
  };
});

afterEach(() => {
  view?.dispose();
  view = undefined;
  container.remove();
  global.ResizeObserver = previousObserver;
});

function findBinding(scene, variable, target) {
  let match;
  scene.traverse((object) => {
    const binding = object.userData.fmiBindings?.find((item) => item.variable === variable && item.target === target);
    if (binding) match = { object, binding };
  });
  expect(match).toBeDefined();
  return match;
}

it('keeps exported oscillator bindings aligned with the mounted scene and releases its geometry on unmount', () => {
  view = createMassSpringCanvas(container);
  view.render();
  const [scene, camera] = mockRenderer.render.mock.lastCall;
  const mass = findBinding(scene, 'x', 'position.x');
  const spring = findBinding(scene, 'x', 'scale.x');
  const anchor = scene.getObjectByName('Anchor socket');
  const anchorPosition = anchor.getWorldPosition(new Vector3());

  for (const displacement of [0, 1.25, -0.8]) {
    view.setSample({ x: displacement });
    expect(mass.object.position.x).toBeCloseTo(displacement * mass.binding.scale + mass.binding.offset);
    expect(spring.object.scale.x).toBeCloseTo(displacement * spring.binding.scale + spring.binding.offset);
    expect(anchor.getWorldPosition(new Vector3())).toEqual(anchorPosition);
  }
  view.setSample({ x: -100 });
  expect(spring.object.scale.x).toBeGreaterThan(0);
  view.setSample({ x: NaN });
  expect(mass.object.position.x).toBeCloseTo(mass.binding.scale + mass.binding.offset);

  size = { width: 960, height: 540 };
  resize();
  expect(camera.aspect).toBeCloseTo(16 / 9);
  expect(mockRenderer.setSize).toHaveBeenLastCalledWith(960, 540);
  const disposeGeometry = jest.spyOn(anchor.geometry, 'dispose');
  view.dispose();
  view.dispose();
  view.render();
  expect(disposeGeometry).toHaveBeenCalledTimes(1);
  expect(disconnect).toHaveBeenCalledTimes(1);
  expect(mockRenderer.dispose).toHaveBeenCalledTimes(1);
  expect(mockRenderer.render).toHaveBeenCalledTimes(1);
  expect(container.querySelector('canvas')).toBeNull();
});

it('keeps signed DC motor telemetry consistent with its exported gauges and supports keyboard zoom', () => {
  view = createJaxonomyMotorScene(container);
  const current = findBinding(view.scene, 'amp_i', 'rotation.z');
  const speed = findBinding(view.scene, 'speed_w_rel', 'rotation.z');
  const rotor = view.scene.getObjectByName('Rotor · animated from measured speed_w_rel');
  const coil = view.scene.getObjectByName('Armature coil 1');
  const baseGlow = coil.material.emissiveIntensity;

  view.setSample({ angle: 20, current: 7.5, speed: -125 });
  expect(current.object.rotation.z).toBeLessThan(0);
  expect(current.object.rotation.z).toBeCloseTo(7.5 * current.binding.scale);
  expect(speed.object.rotation.z).toBeGreaterThan(0);
  expect(speed.object.rotation.z).toBeCloseTo(-125 * speed.binding.scale);
  expect(rotor.rotation.x).toBeCloseTo(2);
  expect(coil.material.emissiveIntensity).toBeGreaterThan(baseGlow);

  view.setSample({ current: -7.5, speed: 125 });
  expect(current.object.rotation.z).toBeGreaterThan(0);
  expect(speed.object.rotation.z).toBeLessThan(0);
  expect(rotor.rotation.x).toBe(0);
  view.setSample({});
  expect(Math.abs(current.object.rotation.z)).toBe(0);
  expect(Math.abs(speed.object.rotation.z)).toBe(0);

  const canvas = container.querySelector('canvas');
  const initialPosition = view.camera.position.clone();
  expect(canvas).toHaveAttribute('tabindex', '0');
  const zoomIn = new KeyboardEvent('keydown', { key: '+', cancelable: true });
  canvas.dispatchEvent(zoomIn);
  expect(zoomIn.defaultPrevented).toBe(true);
  expect(view.camera.position.length()).toBeLessThan(initialPosition.length());

  size = { width: 0, height: 0 };
  mockRenderer.setSize.mockClear();
  resize();
  expect(mockRenderer.setSize).not.toHaveBeenCalled();
  size = { width: 600, height: 400 };
  resize();
  expect(view.camera.aspect).toBe(1.5);
  expect(mockRenderer.setSize).toHaveBeenCalledWith(600, 400, false);
  view.render();
  expect(mockRenderer.render).toHaveBeenCalledWith(view.scene, view.camera);
  view.dispose();
  view = undefined;
  expect(disconnect).toHaveBeenCalledTimes(1);
  expect(canvas.isConnected).toBe(false);
});
