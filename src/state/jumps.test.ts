import { expect, test } from 'bun:test'
import { NO_JUMPS, MAX_JUMPS, parseJumps, pushJump, stepJump, type JumpList } from './jumps'

function walk(list: JumpList, here: number, direction: -1 | 1) {
  const step = stepJump(list, here, direction)
  if (!step) throw new Error(`no ${direction === -1 ? 'back' : 'forward'} from ${here}`)
  return step
}

test('back walks to each place jumped from, forward returns, and the live place is kept for forward', () => {
  let list = pushJump(NO_JUMPS, 100, 500)
  list = pushJump(list, 503, 900)
  let step = walk(list, 905, -1)
  expect(step.to).toBe(503)
  step = walk(step.list, 503, -1)
  expect(step.to).toBe(100)
  expect(stepJump(step.list, 100, -1)).toBeNull()
  step = walk(step.list, 100, 1)
  expect(step.to).toBe(503)
  step = walk(step.list, 503, 1)
  expect(step.to).toBe(905)
  expect(stepJump(step.list, 905, 1)).toBeNull()
})

test('stepping to a neighbouring sentence is not a jump, and nothing is ahead before going back', () => {
  expect(pushJump(NO_JUMPS, 10, 11)).toBe(NO_JUMPS)
  expect(pushJump(NO_JUMPS, 10, 9)).toBe(NO_JUMPS)
  expect(stepJump(NO_JUMPS, 10, -1)).toBeNull()
  expect(stepJump(pushJump(NO_JUMPS, 10, 40), 40, 1)).toBeNull()
})

test('jumps that leave from within a few sentences of the last place coalesce into one stop', () => {
  let list = pushJump(NO_JUMPS, 200, 10)
  list = pushJump(list, 10, 13)
  list = pushJump(list, 13, 15)
  list = pushJump(list, 15, 600)
  expect(list.places).toEqual([200, 15])
  const step = walk(list, 600, -1)
  expect(step.to).toBe(15)
  expect(walk(step.list, 15, -1).to).toBe(200)
})

test('going back from close to the last stop skips straight to the one before it', () => {
  const list = pushJump(pushJump(NO_JUMPS, 100, 500), 500, 300)
  expect(walk(list, 498, -1).to).toBe(100)
  expect(stepJump(pushJump(NO_JUMPS, 100, 500), 102, -1)).toBeNull()
})

test('a new jump after going back drops the places ahead, like an editor jump list', () => {
  let list = pushJump(NO_JUMPS, 100, 500)
  list = pushJump(list, 500, 900)
  const back = walk(list, 900, -1)
  expect(back.to).toBe(500)
  list = pushJump(back.list, 500, 50)
  expect(list.places).toEqual([100, 500])
  expect(stepJump(list, 50, 1)).toBeNull()
  expect(walk(list, 50, -1).to).toBe(500)
})

test('where you read to after going back is where forward and back return to', () => {
  let list = pushJump(NO_JUMPS, 100, 500)
  list = pushJump(list, 500, 900)
  let step = walk(list, 900, -1)
  step = walk(step.list, 520, -1)
  expect(step.to).toBe(100)
  expect(walk(step.list, 100, 1).to).toBe(520)
})

test('the history is capped and keeps the newest places', () => {
  let list = NO_JUMPS
  for (let i = 0; i < MAX_JUMPS + 20; i++) list = pushJump(list, i * 10, i * 10 + 5)
  expect(list.places).toHaveLength(MAX_JUMPS)
  expect(list.places[0]).toBe(200)
  expect(list.at).toBe(MAX_JUMPS)
})

test('a stored history is parsed against the text it belongs to and never points past its end', () => {
  expect(parseJumps({ places: [3, 40, 9], at: 1 }, 50)).toEqual({ places: [3, 40, 9], at: 1 })
  expect(parseJumps({ places: [3, 40, 9], at: 1 }, 20)).toEqual({ places: [3, 9], at: 2 })
  expect(parseJumps({ places: [3, 'x'], at: 0 }, 20)).toEqual({ places: [3], at: 1 })
  expect(parseJumps({ places: [3], at: 99 }, 20)).toEqual({ places: [3], at: 1 })
  expect(parseJumps('nonsense', 20)).toBe(NO_JUMPS)
  expect(parseJumps(null, 20)).toBe(NO_JUMPS)
})
