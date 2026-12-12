export type JumpList = { readonly places: readonly number[]; readonly at: number }

export const NO_JUMPS: JumpList = { places: [], at: 0 }
export const JUMP_NEAR = 3
export const MAX_JUMPS = 100

export function pushJump(list: JumpList, from: number, to: number): JumpList {
  if (Math.abs(to - from) <= JUMP_NEAR) return list
  const kept = list.places.slice(0, list.at)
  const last = kept.length - 1
  if (last >= 0 && Math.abs(kept[last] - from) <= JUMP_NEAR) kept[last] = from
  else kept.push(from)
  const places = kept.slice(-MAX_JUMPS)
  return { places, at: places.length }
}

export function stepJump(list: JumpList, here: number, direction: -1 | 1): { list: JumpList; to: number } | null {
  const places = list.places.slice()
  let at = list.at
  if (at >= places.length) {
    if (direction === 1) return null
    const last = places.length - 1
    if (last >= 0 && Math.abs(places[last] - here) <= JUMP_NEAR) places[last] = here
    else places.push(here)
    at = places.length - 1
  } else {
    places[at] = here
  }
  const next = at + direction
  if (next < 0 || next >= places.length) return null
  return { list: { places, at: next }, to: places[next] }
}

export function parseJumps(value: unknown, sentenceCount: number): JumpList {
  if (!value || typeof value !== 'object') return NO_JUMPS
  const { places, at } = value as { places?: unknown; at?: unknown }
  if (!Array.isArray(places) || typeof at !== 'number' || !Number.isSafeInteger(at)) return NO_JUMPS
  const kept = places.filter((place): place is number => Number.isSafeInteger(place) && place >= 0 && place < sentenceCount).slice(-MAX_JUMPS)
  if (kept.length !== places.length) return { places: kept, at: kept.length }
  return { places: kept, at: Math.max(0, Math.min(kept.length, at)) }
}

const JUMPS_KEY = 'reflow-jumps'

function readAll(): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(sessionStorage.getItem(JUMPS_KEY) ?? '{}')
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {}
  } catch {
    return {}
  }
}

export function loadJumps(id: string | null, sentenceCount: number): JumpList {
  return id ? parseJumps(readAll()[id], sentenceCount) : NO_JUMPS
}

export function saveJumps(id: string | null, list: JumpList, keep: readonly string[]) {
  if (!id) return
  const all = readAll()
  const next: Record<string, unknown> = {}
  for (const other of keep) if (other !== id && all[other]) next[other] = all[other]
  if (list.places.length > 0) next[id] = list
  try { sessionStorage.setItem(JUMPS_KEY, JSON.stringify(next)) } catch {}
}
