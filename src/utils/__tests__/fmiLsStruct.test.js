import { getFmiLsStructMapData, normalizeFmiLsStruct } from '../fmiLsStruct'

const standard = 'org.fmi-standard.fmi-ls-struct'
const member = (variableName, kind, extra = {}) => ({
  variableName, memberName: variableName, variableKind: `${standard}.map.${kind}`, ...extra,
})
const map = (name, members, kind = 'rectilinearGrid') => ({
  name, members, matchingRule: `${standard}.map`, terminalKind: `${standard}.map.${kind}`,
})
const manifest = (...maps) => ({ manifestName: standard, manifestVersion: '1.0', maps })
const vector = (name, start, dimension) => ({ name, type: 'Float64', start, dimensions: [dimension] })

test('rejects individual inaccessible or malformed maps while keeping a valid sibling', () => {
  const axis = member('speed', 'domain', { orderingConstraint: 'increasing' })
  const torque = member('torque', 'codomain')
  const good = map('curve', [axis, member('rpm', 'domainInput'), torque])
  const metadata = manifest(
    map('missing variable', [axis, member('hidden', 'codomain')]),
    map('wrong order', [axis, torque, member('rpm', 'domainInput')]),
    map('duplicate variable', [axis, { ...torque, variableName: 'speed' }]),
    map('irregular has no ordering declaration', [axis, torque], 'irregular'),
    good,
    { ...good },
  )

  expect(normalizeFmiLsStruct(metadata, new Set(['speed', 'torque', 'rpm'])).maps).toEqual([good])
})

test('uses live operating outputs and structural dimensions while sampling paired endpoints', () => {
  const sampleCount = 300
  const values = Array.from({ length: sampleCount }, (_, index) => index)
  const metadata = manifest(map('motor', [
    member('speed', 'domain', { orderingConstraint: 'strictlyIncreasing' }),
    member('command', 'domainInput'), member('torque', 'codomain'), member('measured', 'codomainOutput'),
  ]))
  const variables = [
    vector('speed', [0, 1], { valueReference: 17 }),
    { ...vector('torque', [], { variableName: 'n' }), unit: 'N.m' },
    { name: 'n', type: 'UInt64', valueReference: 17, start: 2 },
    { name: 'command', type: 'Float64', start: 5 },
    { name: 'measured', type: 'Float64', start: 999 },
  ]
  const [curve] = getFmiLsStructMapData(metadata, variables, {
    n: String(sampleCount), speed: values, torque: values.map((value) => 2 * value),
  }, { measured: [12, 16] })

  expect(curve).toMatchObject({ supportedValues: true, shape: [sampleCount], curveDiagnostics: [] })
  expect(curve.axes[0].operatingPoint.values).toEqual([5])
  expect(curve.codomains[0].currentOutput.values).toEqual([16])
  const [{ x, y }] = curve.series
  expect(x).toHaveLength(256)
  expect(x[0]).toBe(0)
  expect(x.at(-1)).toBe(sampleCount - 1)
  expect(y).toEqual(x.map((value) => 2 * value))
})

test('shows points for a nonmonotonic axis but drops a ragged codomain', () => {
  const metadata = manifest(map('curve', [
    member('speed', 'domain', { orderingConstraint: 'strictlyIncreasing' }),
    member('torque', 'codomain'), member('broken', 'codomain'),
  ]))
  const [curve] = getFmiLsStructMapData(metadata, [
    vector('speed', '10, 10, 20', { start: 3 }),
    vector('torque', [3, 4, 5], { variableName: 'unavailable' }),
    vector('broken', [[1, 2], [3]], { start: 3 }),
  ])

  expect(curve.series).toEqual([expect.objectContaining({
    x: [10, 10, 20], y: [3, 4, 5], orderingConstraint: 'unordered',
  })])
  expect(curve.curveDiagnostics).toEqual(expect.arrayContaining([
    expect.stringContaining('ordering is violated'),
    expect.stringContaining('nested array is not rectangular'),
  ]))
  expect(curve.curveNotes).toEqual([expect.stringContaining('dynamic length')])
})

test('validates dimensions differently for tensor grids and scattered coordinate pairs', () => {
  const members = [member('x', 'domain'), member('y', 'domain'), member('z', 'codomain')]
  const grid = map('grid', members)
  const scattered = map('samples', members, 'irregular')
  const axes = [vector('x', [0, 1], { start: 2 }), vector('y', [2, 3], { start: 2 })]

  const [tensor, invalidScattered] = getFmiLsStructMapData(manifest(grid, scattered), [
    ...axes, { name: 'z', type: 'Float64', start: [[1, 2], [3, 4]], dimensions: [{ start: 2 }, { start: 2 }] },
  ])
  expect(tensor).toMatchObject({ shape: [2, 2], expectedCount: 4, supportedValues: true })
  expect(invalidScattered).toMatchObject({ shape: [2], expectedCount: 2, supportedValues: false })

  const [invalidGrid, samples] = getFmiLsStructMapData(manifest(grid, scattered), [
    ...axes, vector('z', [1, 4], { start: 2 }),
  ])
  expect(invalidGrid.supportedValues).toBe(false)
  expect(samples.supportedValues).toBe(true)
})
