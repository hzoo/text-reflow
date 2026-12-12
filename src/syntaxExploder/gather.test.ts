import { expect, test } from 'bun:test'
import { DEFAULT_RADIUS, RADIUS_ALL, clampRadius, widen } from './gather'

const never = () => false

test('a gather keeps one sentence either side of each match unless told otherwise', () => {
  expect(DEFAULT_RADIUS).toBe(1)
  expect(clampRadius(undefined)).toBe(1)
  expect(clampRadius('2')).toBe(1)
  expect(clampRadius(-3)).toBe(0)
  expect(clampRadius(99)).toBe(RADIUS_ALL)
})

test('context around matches merges where it overlaps and stops at the ends of the text', () => {
  expect(widen([5, 20], 0, 30, never)).toEqual([5, 20])
  expect(widen([5, 20], 1, 30, never)).toEqual([4, 5, 6, 19, 20, 21])
  expect(widen([5, 8], 1, 30, never)).toEqual([4, 5, 6, 7, 8, 9])
  expect(widen([5, 8], 2, 30, never)).toEqual([3, 4, 5, 6, 7, 8, 9, 10])
  expect(widen([0, 29], 2, 30, never)).toEqual([0, 1, 2, 27, 28, 29])
  expect(widen([5, 6, 7], 1, 30, never)).toEqual([4, 5, 6, 7, 8])
})

test('context never reaches over a heading, but a heading that matches is kept', () => {
  const heading = (s: number) => s === 10 || s === 20
  expect(widen([11, 19], 2, 30, heading)).toEqual([11, 12, 13, 17, 18, 19])
  expect(widen([20], 1, 30, heading)).toEqual([19, 20, 21])
})

test('every radius keeps the matches and only grows as it rises', () => {
  const core = [3, 4, 40, 41, 90, 200, 201, 202, 299]
  let last: readonly number[] = core
  for (let r = 1; r <= 6; r++) {
    const shown = widen(core, r, 300, s => s % 50 === 0)
    for (const s of core) expect(shown).toContain(s)
    for (const s of last) expect(shown).toContain(s)
    for (let i = 1; i < shown.length; i++) expect(shown[i]).toBeGreaterThan(shown[i - 1])
    last = shown
  }
})
