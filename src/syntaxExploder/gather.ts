export const RADIUS_MAX = 6
export const RADIUS_ALL = RADIUS_MAX + 1
export const DEFAULT_RADIUS = 1

export function clampRadius(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) ? Math.max(0, Math.min(RADIUS_ALL, value)) : DEFAULT_RADIUS
}

export function widen(core: readonly number[], radius: number, count: number, stop: (sentence: number) => boolean): readonly number[] {
  if (radius <= 0 || core.length === 0) return core
  const out: number[] = []
  for (const s of core) {
    let from = s
    while (from > 0 && s - from < radius && !stop(from - 1)) from--
    let to = s
    while (to + 1 < count && to - s < radius && !stop(to + 1)) to++
    for (let t = Math.max(from, out.length > 0 ? out[out.length - 1] + 1 : 0); t <= to; t++) out.push(t)
  }
  return out
}
