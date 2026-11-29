import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import InputScheduleEditor from '../InputScheduleEditor'
import { normalizeInputSchedule } from '../../utils/inputSchedule'

const speed = { name: 'speed', type: 'Float64', causality: 'input', start: 1 }
const enabled = { name: 'enabled', type: 'Boolean', causality: 'input', start: false }
const mode = {
  name: 'mode', type: 'Enumeration', start: 1,
  enumItems: [{ name: 'Hold', value: 1 }, { name: 'Follow', value: 2 }],
}
const variables = [speed, enabled, mode]

function renderSchedule(initialEvents = [], options = {}) {
  const onChange = jest.fn()
  function Schedule() {
    const [events, setEvents] = useState(initialEvents)
    return (
      <InputScheduleEditor
        variables={variables}
        modelVariables={variables}
        initialValues={{ speed: '2', enabled: 'true' }}
        startTime={2}
        stopTime={4}
        stepSize={0.5}
        events={events}
        onChange={(next) => {
          setEvents(next)
          onChange(next)
        }}
        {...options}
      />
    )
  }
  render(<Schedule />)
  return onChange
}

test('an edited schedule reaches serialization with typed values on the simulation grid', async () => {
  const user = userEvent.setup()
  const onChange = renderSchedule()
  await user.click(screen.getByRole('button', { name: 'Add change' }))
  expect(screen.getByRole('spinbutton', { name: 'Time for speed' })).toHaveValue(2.5)
  expect(screen.getByRole('spinbutton', { name: 'speed value' })).toHaveValue(2)

  await user.selectOptions(screen.getByRole('combobox', { name: /Variable for scheduled/ }), 'enabled')
  const toggle = screen.getByRole('combobox', { name: 'enabled value' })
  expect(toggle).toHaveValue('true')
  await user.selectOptions(toggle, 'false')

  await user.click(screen.getByRole('button', { name: 'Add change' }))
  await user.selectOptions(screen.getAllByRole('combobox', { name: /Variable for scheduled/ })[1], 'mode')
  await user.selectOptions(screen.getByRole('combobox', { name: 'mode value' }), '2')
  expect(normalizeInputSchedule(onChange.mock.lastCall[0], variables, variables, 2, 4, 0.5))
    .toEqual([{ time: 2.5, values: { enabled: false, mode: 2 } }])
})

test('when the interval ends, the editor uses the first free step and keeps existing events', async () => {
  const onChange = renderSchedule([
    { id: 'last', time: 3.5, variable: 'speed', value: 9 },
    { id: 'first', time: 2, variable: 'speed', value: 4 },
  ])
  fireEvent.click(screen.getByRole('button', { name: 'Add change' }))
  expect(onChange.mock.lastCall[0][2]).toMatchObject({ time: 2.5, value: 4 })
  const times = screen.getAllByRole('spinbutton', { name: 'Time for speed' })
  expect(times.map((input) => Number(input.value))).toEqual([2, 2.5, 3.5])

  fireEvent.change(times[1], { target: { value: '3' } })
  fireEvent.click(screen.getAllByRole('button', { name: 'Remove speed change' })[0])
  expect(normalizeInputSchedule(onChange.mock.lastCall[0], variables, variables, 2, 4, 0.5))
    .toEqual([{ time: 3, values: { speed: 4 } }, { time: 3.5, values: { speed: 9 } }])
})

test('a schedule with every grid point occupied never adds an event at stop time', () => {
  const onChange = renderSchedule([2, 2.5, 3, 3.5].map((time) => ({
    id: String(time), time, variable: 'speed', value: 1,
  })))
  fireEvent.click(screen.getByRole('button', { name: 'Add change' }))
  expect(onChange).not.toHaveBeenCalled()
  expect(screen.getAllByRole('spinbutton', { name: 'Time for speed' })).toHaveLength(4)
})
