import type { DocumentModel, Word } from './document'

export type BeatId = 'reader' | 'ladder'

export type Metrics = {
  charW: number
  lineH: number
  maxCols: number
  padX: number
  padY: number
  spaceW: number
}

export type LayoutContext = {
  model: DocumentModel
  metrics: Metrics
  words?: Word[]
  paragraphBreakRows?: number
  pin?: { index: number; x: number }
  gapRows?: number
}

export type LayoutResult = { maxRow: number }

export type FocusStyleId = 'highlight' | 'gray' | 'redact' | 'none'

export type FocusStyle = {
  id: FocusStyleId
  name: string
}

export const FOCUS_STYLES: Record<FocusStyleId, FocusStyle> = {
  highlight: { id: 'highlight', name: 'Highlight' },
  gray: { id: 'gray', name: 'Gray' },
  redact: { id: 'redact', name: 'Redact' },
  none: { id: 'none', name: 'None' },
}
