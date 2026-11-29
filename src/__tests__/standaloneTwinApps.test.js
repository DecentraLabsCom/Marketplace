import { fireEvent } from '@testing-library/dom';

const find = (id) => document.getElementById(id);

const springModel = {
  fmiVersion: '3.0',
  simulationType: 'ModelExchange',
  supportsFmiLsDae: true,
  defaultStartTime: 2,
  defaultStopTime: 12,
  defaultStepSize: 0.025,
  modelVariables: [
    { name: 'm', type: 'Float64', causality: 'parameter', unit: 'kg', start: 2.5 },
    { name: 'k', type: 'Float64', causality: 'parameter', unit: 'N/m', start: 3 },
    { name: 'x', type: 'Float64', causality: 'output', unit: 'm' },
    { name: 'v', type: 'Float64', causality: 'output', unit: 'm/s' },
    { name: 'E', type: 'Float64', causality: 'output', unit: 'J' },
  ],
};

const motorModel = {
  defaultStartTime: 1,
  defaultStopTime: 6,
  defaultStepSize: 0.025,
  modelVariables: [
    { name: 'v_supply', type: 'Real', causality: 'input', unit: 'V', start: 9, min: -24, max: 24 },
    { name: 'amp_i', type: 'Real', causality: 'output', unit: 'A' },
    { name: 'speed_w_rel', type: 'Real', causality: 'output', unit: 'rad/s' },
  ],
};

let client;
let protocol;
let scene;
let chart;
let frames;
let listeners;

beforeEach(() => {
  document.body.innerHTML = '<main id="lab-root"></main>';
  client = {
    run: jest.fn().mockResolvedValue(undefined),
    cancel: jest.fn().mockReturnValue(true),
    reportReady: jest.fn(),
    dispose: jest.fn(),
  };
  scene = { setSample: jest.fn(), render: jest.fn(), dispose: jest.fn() };
  chart = Object.fromEntries(
    ['setTransform', 'clearRect', 'beginPath', 'moveTo', 'lineTo', 'stroke', 'fillText']
      .map((name) => [name, jest.fn()]),
  );
  jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(chart);
  jest.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 160, height: 144 });

  frames = new Map();
  let frameId = 0;
  jest.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    frames.set(++frameId, callback);
    return frameId;
  });
  jest.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => frames.delete(id));
  listeners = jest.spyOn(window, 'addEventListener');
  jest.doMock('@decentralabs/digital-twin-app-protocol/client', () => ({
    createDigitalTwinAppClient: (callbacks) => {
      protocol = callbacks;
      return client;
    },
  }));
  jest.doMock('@/app/dev/mass-spring-oscillator/springScene.js', () => ({ createMassSpringCanvas: () => scene }));
  jest.doMock('@/app/dev/jaxonomy-dc-motor/motorScene.js', () => ({ createJaxonomyMotorScene: () => scene }));
});

afterEach(() => {
  window.dispatchEvent(new Event('pagehide'));
  for (const [event, listener] of listeners.mock.calls) {
    if (event === 'resize') window.removeEventListener(event, listener);
  }
  jest.restoreAllMocks();
  document.body.replaceChildren();
});

function renderFrame(timestamp) {
  const callbacks = [...frames.values()];
  frames.clear();
  callbacks.forEach((callback) => callback(timestamp));
}

function mountSpring() {
  jest.isolateModules(() => require('@/app/dev/mass-spring-oscillator/app.js'));
}

function mountMotor() {
  jest.isolateModules(() => require('@/app/dev/jaxonomy-dc-motor/app.js'));
}

describe('standalone mass-spring oscillator', () => {
  it('validates FMI-LS metadata and holds the parameter form until the remote cancellation arrives', async () => {
    mountSpring();
    expect(client.reportReady).toHaveBeenCalledTimes(1);

    fireEvent.click(find('run-button'));
    const firstRequest = client.run.mock.calls[0][0];
    expect(firstRequest.validateModel({ ...springModel, supportsFmiLsDae: false })).toBe(false);
    expect(firstRequest.validateModel({ ...springModel, modelVariables: springModel.modelVariables.slice(0, -1) })).toBe(false);
    expect(firstRequest.validateModel(springModel)).toBe(true);
    expect(find('mass-value')).toHaveValue(2.5);
    expect(find('stiffness-value')).toHaveValue(3);
    expect(find('stop-time')).toHaveValue(12);

    protocol.onSimulationState('running');
    fireEvent.click(find('cancel-button'));
    expect(client.cancel).toHaveBeenCalledTimes(1);
    expect(find('run-feedback')).toHaveTextContent('Stopping simulation');
    expect(find('mass-value')).toBeDisabled();
    protocol.onResultsComplete({ state: 'cancelled', sampleCount: 0 });
    expect(find('mass-value')).toBeEnabled();

    fireEvent.input(find('stop-time'), { target: { value: '1' } });
    fireEvent.keyDown(find('stop-time'), { key: 'Enter' });
    expect(find('run-feedback')).toHaveTextContent('greater than the model start time');
    expect(find('stop-time')).toHaveFocus();
    expect(client.run).toHaveBeenCalledTimes(1);

    client.run.mockRejectedValueOnce(new Error('FMU session expired'));
    fireEvent.input(find('stop-time'), { target: { value: '8' } });
    fireEvent.keyDown(find('stop-time'), { key: 'Enter' });
    await Promise.resolve();
    expect(client.run).toHaveBeenLastCalledWith(expect.objectContaining({
      parameters: { m: 2.5, k: 3 },
      options: { startTime: 2, stopTime: 8, stepSize: 0.025 },
      advanceOptions: { outputVariables: ['x', 'v', 'E'] },
    }));
    expect(find('run-feedback')).toHaveTextContent('FMU session expired');
    expect(find('run-button')).toBeEnabled();
  });

  it('restores saved parameters and shows partial solver output through scrubbing and timed replay', () => {
    mountSpring();
    protocol.onFmuStateLoaded(
      { time: 2, outputs: { x: 3, v: 0, E: 6 } },
      { modelValues: { m: 4, k: 2 } },
    );
    expect(find('mass-value')).toHaveValue(4);
    expect(find('stiffness-value')).toHaveValue(2);
    expect(find('timeline')).toBeDisabled();
    expect(scene.setSample).toHaveBeenLastCalledWith({ x: 3, v: 0, E: 6 });

    protocol.onSamples([
      { time: NaN, outputs: { x: 999 } },
      { time: 3, outputs: { x: 1, E: 6 } },
      { time: 4, outputs: { x: -1, v: -4, E: 6 } },
    ]);
    protocol.onResultsComplete({ state: 'completed', sampleCount: 3 });
    expect(find('sample-count')).toHaveTextContent('3 samples');
    expect(find('timeline')).toBeEnabled();
    fireEvent.input(find('timeline'), { target: { value: '3.5' } });
    expect(scene.setSample).toHaveBeenLastCalledWith({ x: 0, v: -4, E: 6 });

    protocol.onPlaybackRate(2);
    fireEvent.click(find('replay-toggle'));
    renderFrame(1000);
    renderFrame(1500);
    expect(find('timeline')).toHaveValue('2.5');
    expect(scene.setSample).toHaveBeenLastCalledWith({ x: 2, v: 0, E: 6 });
    expect(chart.fillText).toHaveBeenCalledWith('E', 7, expect.any(Number));

    protocol.onReset();
    expect(find('sample-count')).toHaveTextContent('0 samples');
    expect(find('replay-toggle')).toBeDisabled();
    window.dispatchEvent(new Event('pagehide'));
    expect(client.dispose).toHaveBeenCalledTimes(1);
    expect(scene.dispose).toHaveBeenCalledTimes(1);
    expect(frames.size).toBe(0);
  });
});

describe('standalone DC motor', () => {
  it('prioritizes an experiment schedule at its start and restores the editable FMU defaults on deselection', () => {
    mountMotor();
    fireEvent.click(find('run-button'));
    const initialRun = client.run.mock.calls[0][0];
    expect(initialRun.validateModel({ ...motorModel, modelVariables: motorModel.modelVariables.slice(1) })).toBe(false);
    expect(initialRun.validateModel(motorModel)).toBe(true);
    protocol.onSimulationState('completed');
    expect(find('voltage-help')).toHaveTextContent('FMU range: -24 to 24 V');

    fireEvent.input(find('supply-voltage'), { target: { value: '36' } });
    fireEvent.keyDown(find('supply-voltage'), { key: 'Enter' });
    expect(find('run-feedback')).toHaveTextContent('between -24 and 24 V');
    expect(client.run).toHaveBeenCalledTimes(1);

    protocol.onFmiLsExperiment({
      name: 'Reverse <limit>',
      options: { startTime: 2, stopTime: 5 },
      inputSchedule: [
        { time: 2, values: { v_supply: -12 } },
        { time: 3, values: { v_supply: 12 } },
      ],
    });
    expect(find('experiment-note')).toHaveTextContent('Reverse <limit>');
    expect(find('experiment-note').querySelector('limit')).toBeNull();
    expect(find('supply-voltage')).toBeDisabled();
    expect(find('stop-time')).toBeDisabled();
    fireEvent.click(find('run-button'));
    expect(client.run).toHaveBeenLastCalledWith(expect.objectContaining({
      parameters: { v_supply: -12 },
      options: { startTime: 1, stopTime: 5, stepSize: 0.025 },
      batchPolicy: 'adaptive',
    }));
    expect(client.run.mock.calls[1][0].parametersFromModel(motorModel)).toEqual({ v_supply: -12 });

    protocol.onSimulationState('cancelled');
    protocol.onFmiLsExperiment(null);
    expect(find('experiment-note')).not.toBeVisible();
    expect(find('supply-voltage')).toHaveValue(9);
    expect(find('supply-voltage')).toBeEnabled();
    expect(find('stop-time')).toHaveValue(6);
    expect(client.run.mock.calls[1][0].parametersFromModel(motorModel)).toEqual({});
  });

  it('integrates rotor motion across batches and replays it at the selected rate', () => {
    mountMotor();
    protocol.onReset();
    protocol.onSimulationState('running');
    protocol.onSamples([
      { time: 1, outputs: { amp_i: 2, speed_w_rel: 2 } },
      { time: 1.5, outputs: { amp_i: 999 } },
    ]);
    protocol.onSamples([
      { time: 2, outputs: { amp_i: 2, speed_w_rel: 6 } },
      { time: 3, outputs: { amp_i: 2, speed_w_rel: 10 } },
    ]);
    expect(scene.setSample).toHaveBeenLastCalledWith({ angle: 12, current: 2, speed: 10 });
    expect(find('sample-count')).toHaveTextContent('3 samples');
    expect(find('replay-toggle')).toBeDisabled();
    protocol.onResultsComplete({ state: 'completed', sampleCount: 3 });
    protocol.onSimulationState('completed');
    fireEvent.input(find('timeline'), { target: { value: '2.5' } });
    expect(scene.setSample).toHaveBeenLastCalledWith({ angle: 8, current: 2, speed: 8 });

    protocol.onPlaybackRate(2);
    fireEvent.click(find('replay-toggle'));
    renderFrame(1000);
    renderFrame(1500);
    expect(find('timeline')).toHaveValue('1.5');
    expect(scene.setSample).toHaveBeenLastCalledWith({ angle: 2, current: 2, speed: 4 });
    expect(chart.lineTo.mock.calls.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y))).toBe(true);

    protocol.onReset();
    expect(scene.setSample).toHaveBeenLastCalledWith({ angle: 0, current: 0, speed: 0 });
    expect(find('timeline')).toBeDisabled();
  });
});
