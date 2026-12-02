'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { MAX_SAMPLES_PER_BATCH } from '@decentralabs/digital-twin-app-protocol'
import { connectFmuSession } from '@decentralabs/digital-twin-app-protocol/fmu-client'
import {
  getRealtimePaceWaitMs,
  getRealtimePacedBatchSize,
} from '@decentralabs/digital-twin-app-protocol/batch-controller'
import { normalizeInitializationParameters, normalizeSimulationParameters } from '../utils/simulationParameters'
import { getSimulationOptionsError, normalizeSimulationTimeOptions } from '../utils/simulationTime'
import {
  createInteractiveBatchController,
  getInteractiveBatchPlan,
  observeInteractiveBatch,
} from '../utils/interactiveBatchController'
import {
  getInputUpdateIntervalMs,
  getInputUpdateRetryDelayMs,
  getInputUpdateQuota,
} from '@decentralabs/digital-twin-app-protocol/input-update-quota'
import { createFmuStateModelValues, createFmuStateSample } from '../utils/fmuStateCheckpoint'

const VALID_ADVANCE_STOP_REASONS = new Set([
  'target_reached', 'max_samples', 'compute_budget', 'early_return', 'simulation_finished',
])
const FIXED_BATCH_MAX_COMPUTE_MS = 50
const STEP_SAMPLE_METADATA_KEYS = [
  'eventOccurred', 'eventHandlingNeeded', 'earlyReturn', 'terminateSimulation', 'finished', 'finishReason',
]

function hasValidAdvanceMetrics(response, samples) {
  return Number.isFinite(response?.computeMs) && response.computeMs >= 0
    && response.samplesReturned === samples.length
    && Number.isFinite(response.sampleBytes) && response.sampleBytes >= 0
    && Number.isSafeInteger(response.stepsExecuted) && response.stepsExecuted > 0
    && Number.isSafeInteger(response.inputEventsApplied) && response.inputEventsApplied >= 0
    && Number.isFinite(response.computeBudgetOverrunMs) && response.computeBudgetOverrunMs >= 0
    && VALID_ADVANCE_STOP_REASONS.has(response.stopReason)
}

function sameParameterValue(left, right) {
  return JSON.stringify(left) === JSON.stringify(right)
}

function getSimulationTimeTolerance(...times) {
  return Math.max(1e-12, ...times.map((time) => Math.abs(time) * 1e-12))
}

function hasReachedSimulationTime(currentTime, targetTime) {
  return currentTime >= targetTime - getSimulationTimeTolerance(currentTime, targetTime)
}

function getReadableOutputNames(modelVariables, access) {
  return modelVariables
    .filter((variable) => variable?.causality === 'output' && access?.variables?.[variable.name]?.read === true)
    .map((variable) => variable.name)
}

async function waitForRealtimeRetry(delayMs, signal, maxDelayMs = 10_000) {
  if (!Number.isFinite(delayMs) || delayMs < 1 || delayMs > maxDelayMs) {
    throw new Error('The FMU runtime returned an invalid retry delay.')
  }
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort)
      resolve()
    }, delayMs)
    const abort = () => {
      clearTimeout(timer)
      reject(signal.reason || new DOMException('The operation was aborted.', 'AbortError'))
    }
    signal?.addEventListener('abort', abort, { once: true })
    if (signal?.aborted) abort()
  })
}

async function requestRealtimeOperation(session, type, expectedType, payload, signal, onRequestComplete) {
  const operationStartedAt = performance.now()
  let rateLimitWaitMs = 0
  for (;;) {
    signal?.throwIfAborted()
    try {
      const response = await session.request(type, expectedType, payload)
      onRequestComplete?.({
        responseMs: performance.now() - operationStartedAt,
        rateLimitWaitMs,
      })
      return response
    } catch (error) {
      const inputRetryAfterMs = getInputUpdateRetryDelayMs(error, session.capabilities)
      if (inputRetryAfterMs !== null && payload?.inputValues && Object.keys(payload.inputValues).length) {
        const retryStartedAt = performance.now()
        const quota = getInputUpdateQuota(session.capabilities)
        await waitForRealtimeRetry(inputRetryAfterMs, signal, quota.windowMs + 1000)
        rateLimitWaitMs += performance.now() - retryStartedAt
        continue
      }
      if (error?.code !== 'OUTPUT_READ_RATE_LIMITED') {
        onRequestComplete?.({
          responseMs: performance.now() - operationStartedAt,
          rateLimitWaitMs,
        })
        throw error
      }
      const retryStartedAt = performance.now()
      await waitForRealtimeRetry(Number(error.retryAfterMs), signal)
      rateLimitWaitMs += performance.now() - retryStartedAt
    }
  }
}

export default function useInteractiveTwinExecution({
  getConnection,
  options,
  parameters,
  modelVariables,
  editableVariables,
  runtimeVariables,
  variableAccess,
  variableAccessState,
  supported,
  fmuStateSupported = false,
  onFmuStateCheckpoint = () => {},
  batchPolicy = 'adaptive',
  fixedBatchSamples = MAX_SAMPLES_PER_BATCH,
  executionPace = 'realtime',
  onRunStart,
  onSample,
  onSamples,
  onRunFinish,
  onParameterChange,
}) {
  const [status, setStatus] = useState('idle')
  const [mode, setMode] = useState(null)
  const [simulationTime, setSimulationTime] = useState(0)
  const [liveParameters, setLiveParameters] = useState({})
  const [checkpointError, setCheckpointError] = useState('')
  const [canCaptureState, setCanCaptureState] = useState(false)
  const [capturingState, setCapturingState] = useState(false)

  const sessionRef = useRef(null)
  const completedSessionTimerRef = useRef(null)
  const controllerRef = useRef(null)
  const advanceInFlightRef = useRef(false)
  const continuousRequestedRef = useRef(false)
  const continuousLoopActiveRef = useRef(false)
  const continuousLoopPromiseRef = useRef(null)
  const continuousLoopInstanceRef = useRef(null)
  const endAfterAdvanceRef = useRef(false)
  const simulationTimeRef = useRef(0)
  const readableOutputNamesRef = useRef([])
  const latestSampleRef = useRef(null)
  const latestSampleIndexRef = useRef(-1)
  const latestBatchReceivedAtRef = useRef(null)
  const renderedSampleIndexRef = useRef(-1)
  const observedRenderedSampleIndexRef = useRef(-1)
  const pendingPresentationSampleIndexRef = useRef(null)
  const lastSampleSequenceRef = useRef(null)
  const renderDelayRef = useRef(null)
  const batchControllerRef = useRef(null)
  const realtimePacingRef = useRef(null)
  const liveParametersRef = useRef({})
  const appliedRuntimeParametersRef = useRef({})
  const pendingRuntimeInputChangedAtRef = useRef(null)
  const lastInputUpdateAtRef = useRef(null)
  const mountedRef = useRef(false)
  const finishingRef = useRef(false)

  const clearCompletedSessionTimer = useCallback(() => {
    if (completedSessionTimerRef.current !== null) {
      clearTimeout(completedSessionTimerRef.current)
      completedSessionTimerRef.current = null
    }
  }, [])

  const releaseCompletedSession = useCallback(() => {
    if (controllerRef.current) return false
    clearCompletedSessionTimer()
    sessionRef.current?.close()
    sessionRef.current = null
    if (mountedRef.current) setCanCaptureState(false)
    return true
  }, [clearCompletedSessionTimer])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      clearCompletedSessionTimer()
      sessionRef.current?.close()
      sessionRef.current = null
      controllerRef.current?.abort()
      controllerRef.current = null
    }
  }, [clearCompletedSessionTimer])

  const appendSamples = useCallback((samples) => {
    if (!Array.isArray(samples) || samples.length === 0) return
    const latestSample = samples[samples.length - 1]
    latestSampleRef.current = createFmuStateSample(latestSample?.time, latestSample?.outputs)
    latestSampleIndexRef.current += samples.length
    const samplesWithInputs = samples.map((sample) => ({
      ...sample,
      inputs: { ...liveParametersRef.current, ...appliedRuntimeParametersRef.current },
    }))
    if (typeof onSamples === 'function') {
      onSamples(samplesWithInputs)
      return
    }
    for (const sample of samplesWithInputs) onSample?.(sample.time, sample.outputs)
  }, [onSample, onSamples])

  const reportDisplayedSample = useCallback((sampleIndex, frameTime) => {
    const displayedIndex = Number(sampleIndex)
    if (!Number.isFinite(displayedIndex)) return
    const pendingSampleIndex = pendingPresentationSampleIndexRef.current
    if (pendingSampleIndex === null || displayedIndex < pendingSampleIndex || latestBatchReceivedAtRef.current === null) return

    const renderedAt = Number.isFinite(frameTime) ? frameTime : performance.now()
    const renderDelayMs = Math.max(0, renderedAt - latestBatchReceivedAtRef.current)
    renderedSampleIndexRef.current = pendingSampleIndex
    pendingPresentationSampleIndexRef.current = null
    latestBatchReceivedAtRef.current = null
    renderDelayRef.current = renderDelayMs
  }, [])

  const finishSession = useCallback(async (nextState, message = null, controller = controllerRef.current) => {
    if (!controller || controllerRef.current !== controller || finishingRef.current) return false
    finishingRef.current = true

    continuousRequestedRef.current = false
    endAfterAdvanceRef.current = false
    batchControllerRef.current = null
    realtimePacingRef.current = null
    const session = sessionRef.current
    const retainCompletedSession = nextState === 'completed'
      && session?.capabilities?.fmuState?.getAndSet === true
      && session.capabilities?.fmuState?.serialize === true
    if (!retainCompletedSession) {
      session?.close()
      sessionRef.current = null
    }
    controllerRef.current = null
    advanceInFlightRef.current = false

    finishingRef.current = false
    if (!mountedRef.current) return true
    setCanCaptureState(Boolean(retainCompletedSession))
    clearCompletedSessionTimer()
    if (retainCompletedSession) {
      completedSessionTimerRef.current = setTimeout(() => {
        if (sessionRef.current === session && !controllerRef.current) {
          session.close()
          sessionRef.current = null
          completedSessionTimerRef.current = null
          if (mountedRef.current) setCanCaptureState(false)
        }
      }, 5 * 60 * 1000)
    }
    setMode(null)
    setStatus(nextState === 'completed' ? 'completed' : nextState === 'cancelled' ? 'cancelled' : 'error')
    onRunFinish({ state: nextState, message, parameters: liveParametersRef.current })
    return true
  }, [clearCompletedSessionTimer, onRunFinish])

  const advanceStep = useCallback(async ({ continuous = false } = {}) => {
    const session = sessionRef.current
    const controller = controllerRef.current
    if (!session || !controller || controller.signal.aborted || advanceInFlightRef.current) return false

    const ensureCurrentSession = () => {
      controller.signal.throwIfAborted()
      if (controllerRef.current !== controller || sessionRef.current !== session) {
        throw new DOMException('The operation was aborted.', 'AbortError')
      }
    }

    advanceInFlightRef.current = true
    if (!continuous && mountedRef.current) setStatus('stepping')
    try {
      const getChangedRuntimeValues = () => {
        const runtimeValues = Object.fromEntries(runtimeVariables.flatMap((variable) => {
          const value = liveParametersRef.current[variable.name]
          return value === '' || value === null || value === undefined ? [] : [[variable.name, value]]
        }))
        const normalizedRuntimeValues = normalizeSimulationParameters(runtimeValues, modelVariables)
        const appliedValues = appliedRuntimeParametersRef.current
        return Object.fromEntries(Object.entries(normalizedRuntimeValues).filter(([name, value]) => (
          !Object.prototype.hasOwnProperty.call(appliedValues, name) || !sameParameterValue(appliedValues[name], value)
        )))
      }

      let inputChangedAt = null
      let submittedInputChangedAt = null
      let changedValuesForAdvance = {}
      let changedValues = getChangedRuntimeValues()
      if (Object.keys(changedValues).length > 0) {
        const quota = getInputUpdateQuota(session.capabilities)
        for (;;) {
          ensureCurrentSession()
          const intervalMs = getInputUpdateIntervalMs(session.capabilities)
          const waitMs = lastInputUpdateAtRef.current === null
            ? 0
            : lastInputUpdateAtRef.current + intervalMs - performance.now()
          if (waitMs > 0) await waitForRealtimeRetry(waitMs, controller.signal, quota.windowMs + 1000)
          ensureCurrentSession()
          changedValues = getChangedRuntimeValues()
          if (Object.keys(changedValues).length === 0) break
          submittedInputChangedAt = pendingRuntimeInputChangedAtRef.current
          if (continuous && session.capabilities?.advanceInputValues === true) {
            changedValuesForAdvance = changedValues
            break
          }
          try {
            await session.request('sim.setInputs', 'sim.inputs.updated', { values: changedValues })
            ensureCurrentSession()
            lastInputUpdateAtRef.current = performance.now()
            appliedRuntimeParametersRef.current = { ...appliedRuntimeParametersRef.current, ...changedValues }
            inputChangedAt = submittedInputChangedAt
            if (pendingRuntimeInputChangedAtRef.current === submittedInputChangedAt) {
              pendingRuntimeInputChangedAtRef.current = null
            }
          } catch (error) {
            const retryAfterMs = getInputUpdateRetryDelayMs(error, session.capabilities)
            if (retryAfterMs === null) throw error
            await waitForRealtimeRetry(retryAfterMs, controller.signal, quota.windowMs + 1000)
            ensureCurrentSession()
            continue
          }
          // Send one successful write per advance cycle. Newer edits remain
          // pending and are applied before the next batch.
          break
        }
      } else if (pendingRuntimeInputChangedAtRef.current !== null) {
        pendingRuntimeInputChangedAtRef.current = null
      }

      const currentTime = simulationTimeRef.current
      const stopTime = Number.isFinite(options.stopTime) ? options.stopTime : null
      const stepSize = Number(options.stepSize)
      const remainingTime = stopTime === null ? Infinity : stopTime - currentTime
      if (stopTime !== null && hasReachedSimulationTime(currentTime, stopTime)) {
        await finishSession('completed', null, controller)
        return false
      }

      const readableOutputNames = readableOutputNamesRef.current
      if (continuous) {
        const batchController = batchControllerRef.current
        if (batchPolicy === 'adaptive' && !batchController) {
          throw new Error('The continuous batch controller is unavailable.')
        }
        let plan = batchPolicy === 'adaptive'
          ? getInteractiveBatchPlan(batchController, currentTime, stopTime, stepSize)
          : {
            targetTime: stopTime === null
              ? currentTime + stepSize * fixedBatchSamples
              : Math.min(stopTime, currentTime + stepSize * fixedBatchSamples),
            maxSamples: fixedBatchSamples,
            maxComputeMs: FIXED_BATCH_MAX_COMPUTE_MS,
          }
        const realtimePacing = realtimePacingRef.current
        if (realtimePacing) {
          const pacedSamples = getRealtimePacedBatchSize({
            currentTime,
            stopTime,
            stepSize,
            maxSamples: plan.maxSamples,
            paceClock: realtimePacing,
            now: performance.now(),
          })
          plan = {
            ...plan,
            targetTime: stopTime === null
              ? currentTime + stepSize * pacedSamples
              : Math.min(stopTime, currentTime + stepSize * pacedSamples),
            maxSamples: pacedSamples,
          }
        }
        if (!plan || !Number.isInteger(plan.maxSamples) || plan.maxSamples < 1
          || plan.maxSamples > MAX_SAMPLES_PER_BATCH) {
          throw new Error('The continuous batch settings are invalid.')
        }
        let responseMetrics = null
        const response = await requestRealtimeOperation(session, 'sim.advance', 'sim.samples', {
          targetTime: plan.targetTime,
          maxSamples: plan.maxSamples,
          stepSize,
          maxComputeMs: plan.maxComputeMs,
          ...(Object.keys(changedValuesForAdvance).length ? { inputValues: changedValuesForAdvance } : {}),
          ...(readableOutputNames.length > 0 && readableOutputNames.length <= 512
            ? { outputVariables: readableOutputNames }
            : {}),
        }, controller.signal, (metrics) => { responseMetrics = metrics })
        ensureCurrentSession()
        if (Object.keys(changedValues).length) {
          lastInputUpdateAtRef.current = performance.now()
          appliedRuntimeParametersRef.current = { ...appliedRuntimeParametersRef.current, ...changedValues }
          inputChangedAt = submittedInputChangedAt
          if (pendingRuntimeInputChangedAtRef.current === submittedInputChangedAt) {
            pendingRuntimeInputChangedAtRef.current = null
          }
        }

        const samples = response.samples
        const nextTime = Number(response.simTime)
        const tolerance = Math.max(1e-9, Math.abs(stepSize) * 1e-7)
        if (!Array.isArray(samples) || samples.length < 1 || samples.length > plan.maxSamples
          || !Number.isFinite(nextTime) || nextTime < currentTime - tolerance || nextTime > plan.targetTime + tolerance) {
          throw new Error('The FMU returned an invalid sample batch for the requested advance.')
        }
        if (!hasValidAdvanceMetrics(response, samples)
          || response.maxComputeMs !== plan.maxComputeMs
          || samples.some((sample) => !Number.isSafeInteger(sample?.sequence) || sample.sequence < 1)) {
          throw new Error('The FMU runtime returned invalid compute-budget or event-sequence metadata.')
        }
        let previousTime = currentTime
        let previousSequence = lastSampleSequenceRef.current
        for (const sample of samples) {
          const sampleTime = Number(sample?.time)
          const sequence = sample?.sequence
          const hasSequence = Number.isSafeInteger(sequence) && sequence > 0
          const sameTime = Math.abs(sampleTime - previousTime) <= tolerance
          if (!Number.isFinite(sampleTime) || sampleTime < previousTime - tolerance || sampleTime > nextTime + tolerance
            || !sample.outputs || typeof sample.outputs !== 'object' || Array.isArray(sample.outputs)) {
            throw new Error('The FMU returned an invalid timeline in the sample batch.')
          }
          if ((sameTime && (!hasSequence || (Number.isSafeInteger(previousSequence) && sequence <= previousSequence)))
            || (hasSequence && Number.isSafeInteger(previousSequence) && sequence <= previousSequence)) {
            throw new Error('The FMU returned unordered or unsequenced same-time event samples.')
          }
          if (!sameTime && !hasSequence && Number.isSafeInteger(previousSequence)) {
            throw new Error('The FMU returned a sample timeline with inconsistent sequence metadata.')
          }
          previousTime = sampleTime
          if (hasSequence) previousSequence = sequence
        }
        if (Math.abs(previousTime - nextTime) > tolerance) {
          throw new Error('The FMU returned an incomplete timeline for the requested advance.')
        }
        if (Math.abs(nextTime - currentTime) <= tolerance
          && (!Number.isSafeInteger(previousSequence) || previousSequence <= (lastSampleSequenceRef.current ?? 0))) {
          throw new Error('The FMU returned an advance without a new simulation step or event.')
        }
        lastSampleSequenceRef.current = Number.isSafeInteger(previousSequence) ? previousSequence : null
        const interactionDelayMs = inputChangedAt === null ? null : performance.now() - inputChangedAt
        if (inputChangedAt !== null && pendingRuntimeInputChangedAtRef.current === inputChangedAt) {
          pendingRuntimeInputChangedAtRef.current = null
        }

        simulationTimeRef.current = nextTime
        if (mountedRef.current) setSimulationTime(nextTime)
        const batchReceivedAt = performance.now()
        appendSamples(samples)
        latestBatchReceivedAtRef.current = batchReceivedAt
        pendingPresentationSampleIndexRef.current = latestSampleIndexRef.current

        const hasFreshRenderDelay = renderedSampleIndexRef.current > observedRenderedSampleIndexRef.current
        const renderDelayMs = hasFreshRenderDelay ? renderDelayRef.current : null
        if (hasFreshRenderDelay) observedRenderedSampleIndexRef.current = renderedSampleIndexRef.current
        const nextController = batchPolicy === 'adaptive'
          ? observeInteractiveBatch(batchController, {
            responseMs: responseMetrics?.responseMs,
            computeMs: response.computeMs,
            sampleCount: response.samplesReturned ?? samples.length,
            payloadBytes: response.sampleBytes,
            renderDelayMs,
            rateLimitWaitMs: responseMetrics?.rateLimitWaitMs,
            interactionDelayMs,
            stopReason: response.stopReason,
          })
          : null
        if (nextController) batchControllerRef.current = nextController
        if ((stopTime !== null && hasReachedSimulationTime(nextTime, stopTime)) || response.finished === true) {
          await finishSession('completed', null, controller)
          return false
        }
        if (endAfterAdvanceRef.current) {
          await finishSession('completed', null, controller)
          return false
        }
        return true
      }

      const deltaT = stopTime === null ? stepSize : Math.min(stepSize, remainingTime)
      const response = await requestRealtimeOperation(session, 'sim.step', 'sim.outputs', {
        currentCommunicationPoint: currentTime,
        deltaT,
      }, controller.signal)
      ensureCurrentSession()
      const nextTime = Number(response.simTime ?? response.time)
      const tolerance = Math.max(1e-9, Math.abs(stepSize) * 1e-7)
      const sequence = response.sequence
      const hasSequence = Number.isSafeInteger(sequence) && sequence > 0
      const sameTime = Math.abs(nextTime - currentTime) <= tolerance
      if (!Number.isFinite(nextTime) || nextTime < currentTime - tolerance
        || (stopTime !== null && nextTime > stopTime + tolerance)
        || (sameTime && (!hasSequence || (Number.isSafeInteger(lastSampleSequenceRef.current)
          && sequence <= lastSampleSequenceRef.current)))
        || (hasSequence && Number.isSafeInteger(lastSampleSequenceRef.current)
          && sequence <= lastSampleSequenceRef.current)
        || (!hasSequence && Number.isSafeInteger(lastSampleSequenceRef.current))) {
        throw new Error('The FMU returned an invalid simulation time for the requested step.')
      }
      if (hasSequence) lastSampleSequenceRef.current = sequence
      simulationTimeRef.current = nextTime
      if (mountedRef.current) setSimulationTime(nextTime)
      const sample = {
        time: nextTime,
        outputs: response.values || response.outputs || {},
      }
      if (hasSequence) sample.sequence = sequence
      for (const key of STEP_SAMPLE_METADATA_KEYS) {
        if (response[key] !== undefined) sample[key] = response[key]
      }
      appendSamples([sample])

      if ((stopTime !== null && hasReachedSimulationTime(nextTime, stopTime)) || response.terminated === true
        || response.terminateSimulation === true || response.finished === true) {
        await finishSession('completed', null, controller)
        return false
      }
      if (endAfterAdvanceRef.current) {
        await finishSession('completed', null, controller)
        return false
      }
      if (mountedRef.current) setStatus('paused')
      return true
    } catch (error) {
      const wasCancelled = controller.signal.aborted || error?.name === 'AbortError'
      finishSession(wasCancelled ? 'cancelled' : 'error', error?.message, controller)
      return false
    } finally {
      advanceInFlightRef.current = false
    }
  }, [appendSamples, batchPolicy, finishSession, fixedBatchSamples, modelVariables, options.stepSize, options.stopTime, runtimeVariables])

  const waitForRealtimeStep = useCallback(async (controller) => {
    const pacing = realtimePacingRef.current
    if (!pacing) return true

    const stepSize = Number(options.stepSize)
    const stopTime = Number.isFinite(options.stopTime) ? options.stopTime : null
    while (continuousRequestedRef.current && sessionRef.current) {
      controller.signal.throwIfAborted()
      const currentTime = simulationTimeRef.current
      const waitMs = getRealtimePaceWaitMs({
        currentTime,
        stopTime,
        stepSize,
        paceClock: pacing,
        now: performance.now(),
      })
      if (waitMs <= 0) return true
      await waitForRealtimeRetry(Math.max(1, Math.min(waitMs, 100)), controller.signal, 100)
    }
    return false
  }, [options.stepSize, options.stopTime])

  const startContinuous = useCallback(async () => {
    const session = sessionRef.current
    const controller = controllerRef.current
    if (!session || !controller || continuousRequestedRef.current) return
    continuousRequestedRef.current = true
    continuousLoopActiveRef.current = true
    const loopInstance = {}
    continuousLoopInstanceRef.current = loopInstance
    endAfterAdvanceRef.current = false
    realtimePacingRef.current = executionPace === 'realtime'
      ? { simTime: simulationTimeRef.current, wallTime: performance.now() }
      : null
    if (mountedRef.current) setStatus('continuous')
    const loopPromise = (async () => {
      try {
        while (continuousRequestedRef.current && sessionRef.current === session) {
          if (realtimePacingRef.current && !await waitForRealtimeStep(controller)) break
          const canContinue = await advanceStep({ continuous: true })
          if (!canContinue) break
        }
      } catch (error) {
        const wasCancelled = controller.signal.aborted || error?.name === 'AbortError'
        void finishSession(wasCancelled ? 'cancelled' : 'error', error?.message, controller)
      } finally {
        continuousLoopActiveRef.current = false
        realtimePacingRef.current = null
        if (controllerRef.current === controller && sessionRef.current === session
          && !continuousRequestedRef.current && mountedRef.current) {
          setStatus('paused')
        }
      }
    })()
    continuousLoopPromiseRef.current = loopPromise
    await loopPromise
    if (continuousLoopInstanceRef.current === loopInstance) {
      continuousLoopPromiseRef.current = null
      continuousLoopInstanceRef.current = null
    }
  }, [advanceStep, executionPace, finishSession, waitForRealtimeStep])

  const pauseContinuous = useCallback(() => {
    continuousRequestedRef.current = false
    if (mountedRef.current) setStatus(advanceInFlightRef.current || continuousLoopActiveRef.current ? 'pausing' : 'paused')
    return continuousLoopPromiseRef.current || Promise.resolve()
  }, [])

  const end = useCallback(() => {
    if (!sessionRef.current) {
      const controller = controllerRef.current
      if (controller) controller.abort()
      finishSession('cancelled')
      return
    }
    continuousRequestedRef.current = false
    if (advanceInFlightRef.current) {
      endAfterAdvanceRef.current = true
      if (mountedRef.current) setStatus('stopping')
      return
    }
    void finishSession('completed', null, controllerRef.current)
  }, [finishSession])

  const start = useCallback(async (requestedMode, stateOptions = {}) => {
    if (!supported) {
      onRunFinish({ state: 'error', message: 'Interactive execution is available for reserved FMI 2/3 Co-Simulation digital twins.' })
      return
    }
    if (variableAccessState !== 'ready' || !variableAccess) {
      onRunFinish({ state: 'error', message: 'Variable access is not ready for this reservation.' })
      return
    }
    const checkpointBundle = stateOptions.checkpoint
    const checkpointTime = Number(checkpointBundle?.simTime)
    const activeOptions = normalizeSimulationTimeOptions(options, { includeStepSize: true, requireStopTime: false })
    const optionsError = getSimulationOptionsError(activeOptions, { includeStepSize: true, requireStopTime: false })
    if (optionsError) {
      onRunFinish({ state: 'error', message: optionsError })
      return
    }
    if (controllerRef.current) return
    if (checkpointBundle && !fmuStateSupported) {
      onRunFinish({ state: 'error', message: 'This FMU or provider runtime does not support serialized FMU states.' })
      return
    }
    if (checkpointBundle && (!Number.isFinite(checkpointTime)
      || checkpointTime < activeOptions.startTime
      || (Number.isFinite(activeOptions.stopTime) && checkpointTime >= activeOptions.stopTime))) {
      onRunFinish({ state: 'error', message: 'The saved FMU state must be within the simulation interval. Stop time is absolute and must be later than the saved state.' })
      return
    }

    releaseCompletedSession()

    continuousRequestedRef.current = false
    endAfterAdvanceRef.current = false
    advanceInFlightRef.current = false
    const controller = new AbortController()
    controllerRef.current = controller
    const ensureCurrentRun = () => {
      controller.signal.throwIfAborted()
      if (controllerRef.current !== controller) {
        throw new DOMException('The operation was aborted.', 'AbortError')
      }
    }
    onRunStart()
    if (mountedRef.current) {
      setMode(requestedMode)
      setStatus('connecting')
    }

    liveParametersRef.current = { ...parameters }
    if (mountedRef.current) setLiveParameters(liveParametersRef.current)

    try {
      const initialValues = Object.fromEntries(Object.entries(parameters).filter(([name, value]) => (
        editableVariables.some((variable) => variable.name === name)
        && value !== '' && value !== null && value !== undefined
      )))
      const normalizedParameters = checkpointBundle ? {} : normalizeInitializationParameters(initialValues, modelVariables)
      const runtimeDisplayValues = { ...parameters }
      for (const variable of runtimeVariables) {
        if ((runtimeDisplayValues[variable.name] === undefined || runtimeDisplayValues[variable.name] === '') && variable.start !== undefined) {
          runtimeDisplayValues[variable.name] = variable.start
        }
      }
      liveParametersRef.current = runtimeDisplayValues
      if (mountedRef.current) {
        setLiveParameters(runtimeDisplayValues)
        setSimulationTime(activeOptions.startTime)
      }
      simulationTimeRef.current = activeOptions.startTime
      const runtimeStartValues = Object.fromEntries(runtimeVariables.flatMap((variable) => (
        variable.start === undefined ? [] : [[variable.name, variable.start]]
      )))
      const initializedRuntimeValues = Object.fromEntries(Object.entries(normalizedParameters).filter(([name]) => (
        runtimeVariables.some((variable) => variable.name === name)
      )))
      appliedRuntimeParametersRef.current = { ...runtimeStartValues, ...initializedRuntimeValues }
      if (checkpointBundle) {
        appliedRuntimeParametersRef.current = Object.fromEntries(runtimeVariables.flatMap((variable) => {
          const value = runtimeDisplayValues[variable.name]
          return value === undefined || value === '' || value === null ? [] : [[variable.name, value]]
        }))
      }
      if (!['adaptive', 'fixed'].includes(batchPolicy)) {
        throw new Error('The continuous batch policy is invalid.')
      }
      if (!['fastest', 'realtime'].includes(executionPace)) {
        throw new Error('The continuous execution pace is invalid.')
      }
      if (!Number.isInteger(fixedBatchSamples) || fixedBatchSamples < 1
        || fixedBatchSamples > MAX_SAMPLES_PER_BATCH) {
        throw new Error(`Fixed batch size must be between 1 and ${MAX_SAMPLES_PER_BATCH} samples.`)
      }
      batchControllerRef.current = requestedMode === 'continuous' && batchPolicy === 'adaptive'
        ? createInteractiveBatchController({
          startTime: checkpointBundle ? checkpointTime : activeOptions.startTime,
          stopTime: activeOptions.stopTime,
          stepSize: activeOptions.stepSize,
        })
        : null
      latestSampleIndexRef.current = -1
      latestSampleRef.current = null
      latestBatchReceivedAtRef.current = null
      renderedSampleIndexRef.current = -1
      observedRenderedSampleIndexRef.current = -1
      pendingPresentationSampleIndexRef.current = null
      lastSampleSequenceRef.current = null
      pendingRuntimeInputChangedAtRef.current = null
      lastInputUpdateAtRef.current = null
      renderDelayRef.current = null
      const connection = await getConnection({ signal: controller.signal })
      ensureCurrentRun()
      const session = await connectFmuSession(connection, { signal: controller.signal })
      if (controller.signal.aborted || controllerRef.current !== controller) {
        session.close()
        throw new DOMException('The operation was aborted.', 'AbortError')
      }
      sessionRef.current = session
      if (checkpointBundle
        && (session.capabilities?.fmuState?.getAndSet !== true || session.capabilities?.fmuState?.serialize !== true)) {
        throw new Error('The provider runtime does not support serialized FMU states for this session.')
      }
      if (requestedMode === 'continuous' && session.capabilities?.advanceSamples !== true) {
        throw new Error('The provider FMU runtime does not support batched simulation advances.')
      }
      if (requestedMode === 'continuous' && session.capabilities?.advanceComputeBudget !== true) {
        throw new Error('The provider FMU runtime does not support compute-bounded simulation advances.')
      }
      if (requestedMode === 'continuous' && session.capabilities?.advanceSampleSequences !== true) {
        throw new Error('The provider FMU runtime does not preserve ordered same-time event samples.')
      }
      await session.request('sim.initialize', 'sim.state', {
        parameters: normalizedParameters,
        options: { ...activeOptions, timeMode: requestedMode === 'continuous' ? 'simtime' : 'external' },
        ...(checkpointBundle ? { checkpoint: checkpointBundle.checkpoint } : {}),
      })
      ensureCurrentRun()

      const readableOutputNames = getReadableOutputNames(modelVariables, variableAccess)
      readableOutputNamesRef.current = readableOutputNames
      let initialOutputs = {}
      let initialTime = activeOptions.startTime
      if (readableOutputNames.length > 0) {
        const initial = await session.request('sim.getOutputs', 'sim.outputs', { variables: readableOutputNames })
        ensureCurrentRun()
        initialOutputs = initial.values || {}
        if (Number.isFinite(Number(initial.simTime))) initialTime = Number(initial.simTime)
      }
      simulationTimeRef.current = initialTime
      if (mountedRef.current) {
        setSimulationTime(initialTime)
        setStatus('paused')
      }
      appendSamples([{ time: initialTime, outputs: initialOutputs }])
      if (mountedRef.current) {
        setCanCaptureState(session.capabilities?.fmuState?.getAndSet === true
          && session.capabilities?.fmuState?.serialize === true)
      }
      if (requestedMode === 'continuous') void startContinuous()
    } catch (error) {
      const wasCancelled = controller.signal.aborted || error?.name === 'AbortError'
      finishSession(wasCancelled ? 'cancelled' : 'error', error?.message, controller)
    }
  }, [appendSamples, batchPolicy, editableVariables, executionPace, finishSession, fixedBatchSamples, fmuStateSupported, getConnection, modelVariables, onRunFinish, onRunStart, options, parameters, releaseCompletedSession, runtimeVariables, startContinuous, supported, variableAccess, variableAccessState])

  const captureState = useCallback(async () => {
    const session = sessionRef.current
    if (!session || session.capabilities?.fmuState?.getAndSet !== true
      || session.capabilities?.fmuState?.serialize !== true || capturingState) return null
    setCapturingState(true)
    try {
      const result = await session.request('sim.captureFMUState', 'sim.fmuState')
      const simTime = Number(result.simTime)
      if (!result.checkpoint || !Number.isFinite(simTime)) throw new Error('The provider returned an invalid FMU state checkpoint.')
      const sample = latestSampleRef.current
      const modelValues = createFmuStateModelValues({
        ...liveParametersRef.current,
        ...appliedRuntimeParametersRef.current,
      })
      const bundle = {
        version: 1,
        simTime,
        checkpoint: result.checkpoint,
        ...(sample ? { sample: { ...sample, time: simTime } } : {}),
        ...(Object.keys(modelValues).length ? { modelValues } : {}),
      }
      onFmuStateCheckpoint(bundle)
      if (mountedRef.current) setCheckpointError('')
      if (!controllerRef.current) releaseCompletedSession()
      return bundle
    } catch (error) {
      if (mountedRef.current) setCheckpointError(error?.message || 'The FMU state could not be saved.')
      return null
    } finally {
      if (mountedRef.current) setCapturingState(false)
    }
  }, [capturingState, onFmuStateCheckpoint, releaseCompletedSession])

  const handleInputChange = useCallback((name, value) => {
    if (sessionRef.current) {
      if (!runtimeVariables.some((variable) => variable.name === name)) return
      const next = { ...liveParametersRef.current, [name]: value }
      liveParametersRef.current = next
      pendingRuntimeInputChangedAtRef.current = performance.now()
      if (mountedRef.current) setLiveParameters(next)
      return
    }
    onParameterChange(name, value)
  }, [onParameterChange, runtimeVariables])

  const beginRuntimeInputInteraction = useCallback(() => {
    const waitForPause = ['continuous', 'pausing'].includes(status)
    return {
      pausePromise: waitForPause ? pauseContinuous() : Promise.resolve(),
      waitForPause,
      resumeContinuous: status === 'continuous',
    }
  }, [pauseContinuous, status])

  const commitRuntimeInputInteraction = useCallback(async ({ inputInteraction, hasInputChange } = {}) => {
    try {
      await inputInteraction?.pausePromise
      if (hasInputChange && sessionRef.current && controllerRef.current) await advanceStep()
    } finally {
      if (inputInteraction?.resumeContinuous && sessionRef.current && controllerRef.current) {
        void startContinuous()
      }
    }
  }, [advanceStep, startContinuous])

  const hasActiveSession = ['connecting', 'paused', 'stepping', 'continuous', 'pausing', 'stopping'].includes(status)
  const runtimeInputEditing = ['paused', 'continuous', 'pausing'].includes(status)

  return {
    status,
    mode,
    simulationTime,
    liveParameters,
    hasActiveSession,
    runtimeInputEditing,
    start,
    advanceStep,
    startContinuous,
    pauseContinuous,
    end,
    handleInputChange,
    reportDisplayedSample,
    captureState,
    clearRetainedSession: releaseCompletedSession,
    beginRuntimeInputInteraction,
    commitRuntimeInputInteraction,
    canCaptureState,
    capturingState,
    checkpointError,
  }
}
