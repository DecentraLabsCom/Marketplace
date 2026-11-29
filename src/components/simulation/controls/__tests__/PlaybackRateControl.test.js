import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import PlaybackRateControl from '../PlaybackRateControl'

test('fit-to-duration derives replay speed from the model duration', async () => {
  const user = userEvent.setup()
  const onChange = jest.fn()
  render(<PlaybackRateControl rate={1} modelDuration={40} onChange={onChange} />)

  await user.selectOptions(screen.getByRole('combobox', { name: 'Replay speed' }), 'custom')
  expect(onChange).toHaveBeenLastCalledWith(1.3333)
  await user.selectOptions(screen.getByRole('combobox', { name: 'Fit simulation playback duration' }), '10')
  expect(onChange).toHaveBeenLastCalledWith(4)
  await user.selectOptions(screen.getByRole('combobox', { name: 'Replay speed' }), '0.5')
  expect(onChange).toHaveBeenLastCalledWith(0.5)
  expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument()
})

test('blur restores the current rate when a custom rate is outside its bounds', () => {
  const onChange = jest.fn()
  render(<PlaybackRateControl rate={1.5} onChange={onChange} />)
  const rate = screen.getByRole('spinbutton', { name: /Custom playback speed/ })
  fireEvent.focus(rate)
  fireEvent.change(rate, { target: { value: '0.001' } })
  fireEvent.blur(rate)
  expect(rate).toHaveValue(1.5)
  expect(onChange).not.toHaveBeenCalled()
  expect(screen.getByRole('combobox', { name: 'Fit simulation playback duration' })).toBeDisabled()
})

test('the compact selector preserves a custom rate until the user picks a preset', async () => {
  const user = userEvent.setup()
  const onChange = jest.fn()
  render(<PlaybackRateControl compact rate={1.5} onChange={onChange} />)
  const replay = screen.getByRole('combobox', { name: 'Replay speed' })
  expect(replay).toHaveValue('current')
  await user.selectOptions(replay, '0.2')
  expect(onChange).toHaveBeenCalledWith(0.2)
})
