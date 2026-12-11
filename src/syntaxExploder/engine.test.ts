import { expect, test } from 'bun:test'
import { parseMarkdownText } from './document'
import { createEngine } from './engine'

function withCanvas(source: string, run: (fixture: {
  engine: ReturnType<typeof createEngine>
  flushFrame: () => void
  pendingTimers: () => number
  resize: (width: number, height?: number) => void
  setMaxWidth: (width: number) => void
  focusSentence: (index: number) => void
  click: (x: number, y: number) => void
  images: TestImage[]
  drawnImages: { width: number; height: number }[]
  drawnText: { text: string; x: number; y: number; alpha: number }[]
  openedUrls: string[]
  scales: number[]
  bars: { x: number; y: number; width: number; height: number }[]
  screenBars: { x: number; y: number; width: number; height: number; alpha: number }[]
}) => void) {
  const images: TestImage[] = []
  const drawnImages: { width: number; height: number }[] = []
  const drawnText: { text: string; x: number; y: number; alpha: number }[] = []
  const openedUrls: string[] = []
  const scales: number[] = []
  const bars: { x: number; y: number; width: number; height: number }[] = []
  const screenBars: { x: number; y: number; width: number; height: number; alpha: number }[] = []
  let matrix = { k: 1, x: 0, y: 0 }
  const saved: typeof matrix[] = []
  const frames = new Map<number, FrameRequestCallback>()
  const timers = new Map<number, () => void>()
  const listeners = new Map<string, (event?: { offsetX: number; offsetY: number }) => void>()
  let nextFrameId = 0
  let nextTimerId = 0
  let clock = 1000

  const testWindow = {
    innerWidth: 1024,
    innerHeight: 600,
    addEventListener: (event: string, fn: () => void) => listeners.set(event, fn),
    removeEventListener: (event: string) => listeners.delete(event),
    open: (url: string) => openedUrls.push(url),
  }
  const context = {
    font: '',
    globalAlpha: 1,
    measureText(text: string) {
      const fontSize = Number(this.font.match(/(\d+)px/)?.[1] ?? 18)
      const narrowCharacters = text.split('i').length - 1
      return { width: (text.length - narrowCharacters / 2) * fontSize / 2 }
    },
    clearRect() {}, strokeRect() {},
    setTransform() { matrix = { k: 1, x: 0, y: 0 } },
    save() { saved.push({ ...matrix }) },
    restore() { matrix = saved.pop() ?? matrix },
    translate(x: number, y: number) { matrix = { k: matrix.k, x: matrix.x + x * matrix.k, y: matrix.y + y * matrix.k } },
    scale(x: number) { scales.push(x); matrix = { ...matrix, k: matrix.k * x } },
    fillRect(x: number, y: number, width: number, height: number) {
      bars.push({ x, y, width, height })
      screenBars.push({ x: matrix.x + x * matrix.k, y: matrix.y + y * matrix.k, width: width * matrix.k, height: height * matrix.k, alpha: this.globalAlpha })
    },
    fillText(text: string, x: number, y: number) { drawnText.push({ text, x, y, alpha: this.globalAlpha }) },
    drawImage(_image: unknown, _x: number, _y: number, width: number, height: number) {
      drawnImages.push({ width, height })
    },
  }
  const canvas = {
    style: {},
    getContext: () => context,
    addEventListener: testWindow.addEventListener,
    removeEventListener: testWindow.removeEventListener,
  } as unknown as HTMLCanvasElement

  const globals = {
    window: testWindow,
    Image: class extends TestImage { constructor() { super(); images.push(this) } },
    requestAnimationFrame: (fn: FrameRequestCallback) => { frames.set(++nextFrameId, fn); return nextFrameId },
    cancelAnimationFrame: (id: number) => frames.delete(id),
    setTimeout: (fn: () => void) => { timers.set(++nextTimerId, fn); return nextTimerId },
    clearTimeout: (id: number) => timers.delete(id),
    performance: { now: () => clock },
  }
  const originals = Object.fromEntries(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true })

  let engine: ReturnType<typeof createEngine> | undefined
  try {
    const instance = createEngine({ canvas, words: parseMarkdownText(source) })
    engine = instance
    instance.start()
    run({
      engine: instance,
      flushFrame: () => {
        const pending = [...frames.values()]
        frames.clear()
        clock += 16
        for (const fn of pending) fn(clock)
      },
      pendingTimers: () => timers.size,
      resize: (width, height = testWindow.innerHeight) => {
        testWindow.innerWidth = width
        testWindow.innerHeight = height
        listeners.get('resize')?.()
      },
      setMaxWidth: instance.setMaxWidth,
      focusSentence: (index) => instance.setSentence(index, { snap: true }),
      click: (offsetX, offsetY) => listeners.get('click')?.({ offsetX, offsetY }),
      images,
      drawnImages,
      drawnText,
      openedUrls,
      scales,
      bars,
      screenBars,
    })
  } finally {
    engine?.destroy()
    for (const [key, descriptor] of Object.entries(originals)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
}

class TestImage {
  naturalWidth = 0
  naturalHeight = 0
  onload: (() => void) | null = null

  load(width: number, height: number) {
    this.naturalWidth = width
    this.naturalHeight = height
    this.onload?.()
  }
}

test('canvas preserves the aspect ratio of a loaded image and refits it when the viewport narrows', () => {
  withCanvas('[[image:https://example.com/image.png]]Example[[/image]]', ({ flushFrame, resize, images, drawnImages }) => {
    flushFrame()
    expect(images).toHaveLength(1)
    images[0].load(640, 320)
    flushFrame()
    flushFrame()
    expect(drawnImages.at(-1)).toEqual({ width: 640, height: 320 })

    resize(400)
    flushFrame()
    const resized = drawnImages.at(-1)!
    expect(resized.width).toBeLessThan(400)
    expect(resized.height).toBeCloseTo(resized.width / 2, 0)
  })
})

test('navigation on an empty canvas never announces a focused sentence', () => {
  withCanvas('', ({ engine }) => {
    const focused: Array<number | null> = []
    engine.onStateChange = (_beat, _style, sentence) => focused.push(sentence)

    engine.nextSentence()
    engine.setSentence(null)
    engine.prevSentence()
    engine.goToLastSentence()
    engine.setSentence(0)

    expect(focused).toContain(null)
    expect(focused.every(sentence => sentence === null)).toBe(true)
  })
})

test('a click inside the leading edge of a painted heading link opens its URL', () => {
  const url = 'https://example.com'
  withCanvas(`# Heading [[link:${url}]]link[[/link]]`, ({ flushFrame, click, drawnText, openedUrls }) => {
    flushFrame()
    const link = drawnText.find(entry => entry.text === 'link')!
    click(link.x + 1, link.y + 4)
    expect(openedUrls).toEqual([url])
  })
})

test('changing the reading width keeps the focused sentence vertically anchored during reflow', () => {
  withCanvas('First words on one line move onto separate lines in the narrower view.', ({ flushFrame, setMaxWidth, drawnText }) => {
    const sentenceCenter = () => {
      const ys = drawnText.map(word => word.y)
      return (Math.min(...ys) + Math.max(...ys)) / 2
    }
    flushFrame()
    const before = sentenceCenter()
    const wordCount = drawnText.length
    drawnText.length = 0
    setMaxWidth(300)
    flushFrame()
    expect(drawnText).toHaveLength(wordCount)
    expect(new Set(drawnText.map(word => word.y)).size).toBeGreaterThan(1)
    expect(sentenceCenter()).toBeCloseTo(before, 1)
  })
})

test('Auto refits a resized canvas and manual sizing stops the refit', () => {
  const source = Array.from({ length: 14 }, () => 'The winding trail crosses the meadow.').join(' ')
  withCanvas(source, ({ engine, resize }) => {
    engine.commit({ fontSizing: { kind: 'auto' } })
    const wideSize = engine.getFontSize()
    resize(400, 420)
    expect(engine.getFontSize()).toBeLessThan(wideSize)

    engine.commit({ fontSizing: { kind: 'manual', size: 80 } })
    resize(1024, 600)
    expect(engine.getFontSize()).toBe(80)
  })
})

test('a jump to the far end of a long document paints measured spacing without background work', () => {
  const sentenceCount = 400
  const source = Array.from({ length: sentenceCount }, () => 'iiiiii target.').join('\n')
  withCanvas(source, ({ flushFrame, pendingTimers, focusSentence, drawnText }) => {
    function paintedWordGap() {
      const word = drawnText.find(entry => entry.text === 'iiiiii ')
      const next = drawnText.find(entry => entry.text === 'target.' && entry.y === word?.y)
      return next!.x - word!.x
    }

    flushFrame()
    const openingGap = paintedWordGap()

    drawnText.length = 0
    focusSentence(sentenceCount - 1)
    flushFrame()
    expect(paintedWordGap()).toBe(openingGap)
    expect(pendingTimers()).toBe(0)
  })
})

test('Auto keeps the largest size that fits beside an image that nearly fills the canvas', () => {
  withCanvas('[[image:https://example.com/image.png]]Example[[/image]]', ({ engine, flushFrame, resize, images }) => {
    flushFrame()
    images[0].load(640, 190)
    flushFrame()
    engine.commit({ fontSizing: { kind: 'auto' } })
    resize(1024, 262)
    expect(engine.getFontSize()).toBe(24)
  })
})

test('the overview shrinks a long document to bars and a click there moves the focus', () => {
  const source = Array.from({ length: 300 }, (_, index) => `Sentence number ${index} sits on its own line.`).join('\n')
  withCanvas(source, ({ engine, flushFrame, click, drawnText, bars, scales }) => {
    const focused: Array<number | null> = []
    engine.onStateChange = (_beat, _style, sentence) => focused.push(sentence)
    flushFrame()
    expect(scales.at(-1)).toBe(1)

    engine.toggleOverview()
    for (let i = 0; i < 200; i++) flushFrame()
    drawnText.length = 0
    bars.length = 0
    engine.setFocusStyle('gray')
    flushFrame()
    expect(scales.at(-1)).toBeLessThan(0.3)
    expect(drawnText.map(entry => entry.text)).toEqual(['Sentence number 0 sits on its own line.'])
    expect(bars.length).toBeGreaterThan(100)

    click(512, 590)
    expect(focused.at(-1)).toBeGreaterThan(50)

    engine.toggleOverview()
    for (let i = 0; i < 200; i++) flushFrame()
    expect(scales.at(-1)).toBe(1)
  })
})

test('stepping to the next sentence fades the focus across instead of cutting', () => {
  withCanvas('First sentence here. Second sentence there.', ({ engine, flushFrame, drawnText }) => {
    const alphaOf = (text: string) => drawnText.findLast(entry => entry.text === text)!.alpha
    flushFrame()
    expect(alphaOf('First ')).toBe(1)
    const dimmed = alphaOf('Second ')
    expect(dimmed).toBeLessThan(0.5)

    engine.nextSentence()
    flushFrame()
    expect(alphaOf('First ')).toBeGreaterThan(dimmed)
    expect(alphaOf('First ')).toBeLessThan(1)
    expect(alphaOf('Second ')).toBeGreaterThan(dimmed)
    expect(alphaOf('Second ')).toBeLessThan(1)

    for (let i = 0; i < 200; i++) flushFrame()
    expect(alphaOf('First ')).toBe(dimmed)
    expect(alphaOf('Second ')).toBe(1)
  })
})

test('a font size change lets rewrapped words travel to their new places', () => {
  const source = Array.from({ length: 12 }, (_, index) => `Sentence ${index} has several plain words inside it.`).join(' ')
  withCanvas(source, ({ engine, flushFrame, drawnText }) => {
    engine.commit({ fontSizing: { kind: 'manual', size: 20 } })
    for (let i = 0; i < 200; i++) flushFrame()

    drawnText.length = 0
    engine.commit({ fontSizing: { kind: 'manual', size: 26 } })
    flushFrame()
    const firstFrame = drawnText.map(entry => entry.x)
    for (let i = 0; i < 300; i++) flushFrame()
    drawnText.length = 0
    engine.setFocusStyle('gray')
    flushFrame()
    const settled = drawnText.map(entry => entry.x)
    const travelling = firstFrame.filter((x, index) => Math.abs(x - settled[index]) > 1).length
    expect(travelling).toBeGreaterThan(10)
  })
})

test('resizing the window brings the focused sentence back to the middle', () => {
  const source = Array.from({ length: 40 }, (_, index) => `Sentence ${index} fills a line of its own here.`).join('\n')
  withCanvas(source, ({ flushFrame, focusSentence, resize, drawnText }) => {
    focusSentence(20)
    flushFrame()
    resize(1024, 400)
    for (let i = 0; i < 300; i++) flushFrame()
    drawnText.length = 0
    resize(1024, 400)
    flushFrame()
    const focused = drawnText.filter(entry => entry.alpha === 1).map(entry => entry.y)
    const middle = (Math.min(...focused) + Math.max(...focused)) / 2
    expect(Math.abs(middle - 200)).toBeLessThan(30)
  })
})

test('changing the font size leaves the start of the focused sentence where it was', () => {
  const source = Array.from({ length: 14 }, (_, index) => `Sentence ${index} carries a handful of ordinary words along.`).join(' ')
  withCanvas(source, ({ engine, flushFrame, focusSentence, drawnText }) => {
    const settledStart = () => {
      for (let i = 0; i < 300; i++) flushFrame()
      drawnText.length = 0
      engine.setFocusStyle('gray')
      flushFrame()
      const focused = drawnText.filter(entry => entry.alpha === 1)
      return { x: focused[0].x, text: focused[0].text, lines: new Set(drawnText.map(entry => entry.y)).size }
    }
    engine.commit({ fontSizing: { kind: 'manual', size: 20 } })
    focusSentence(6)
    const before = settledStart()
    expect(before.text).toBe('Sentence ')
    expect(before.x).toBeGreaterThan(100)

    for (const size of [23, 31, 17, 20]) {
      engine.commit({ fontSizing: { kind: 'manual', size } })
      const after = settledStart()
      expect(after.text).toBe('Sentence ')
      expect(after.x).toBe(before.x)
      expect(Math.max(...drawnText.map(entry => entry.x))).toBeLessThan(1024)
    }
  })
})

test('a click on an unfocused sentence at reading size moves the focus there and reports where it came from', () => {
  const source = Array.from({ length: 30 }, (_, index) => `Line ${index} holds a sentence.`).join('\n')
  withCanvas(source, ({ engine, flushFrame, click, drawnText }) => {
    const focused: Array<number | null> = []
    const origins: number[] = []
    engine.onStateChange = (_beat, _style, sentence) => focused.push(sentence)
    engine.onJump = (from) => origins.push(from)
    flushFrame()
    const target = drawnText.filter(entry => entry.text === 'Line ')[4]
    click(target.x + 2, target.y + 4)
    expect(focused.at(-1)).toBe(4)
    expect(origins).toEqual([0])
  })
})

test('search marks every match, lists the sentences that hold one, and paints matches at full ink', () => {
  const source = 'Apples fall far. Nothing here. The apple tree grew. Far apples again.'
  withCanvas(source, ({ engine, flushFrame, drawnText, bars }) => {
    flushFrame()
    expect(engine.setSearch('apple')).toEqual([0, 2, 3])
    expect(engine.setSearch('far apples')).toEqual([3])
    expect(engine.setSearch('zebra')).toEqual([])

    engine.setSearch('tree')
    drawnText.length = 0
    bars.length = 0
    flushFrame()
    expect(bars).toHaveLength(1)
    expect(drawnText.filter(entry => entry.text === 'tree ').at(-1)!.alpha).toBe(1)

    expect(engine.setSearch('  ')).toEqual([])
    bars.length = 0
    engine.setFocusStyle('gray')
    flushFrame()
    expect(bars).toHaveLength(0)
  })
})

test('the plus and minus keys dim the surrounding text while it rewraps', () => {
  const source = ['Rain', 'Wind', 'Snow', 'Fog', 'Hail', 'Sun', 'Frost', 'Mist', 'Dew', 'Ice', 'Heat', 'Cloud'].map(name => `${name} has several plain words inside it.`).join(' ')
  withCanvas(source, ({ engine, flushFrame, focusSentence, drawnText }) => {
    engine.commit({ fontSizing: { kind: 'manual', size: 20 } })
    focusSentence(5)
    for (let i = 0; i < 200; i++) flushFrame()
    const resting = Math.min(...drawnText.slice(-40).map(entry => entry.alpha))

    drawnText.length = 0
    engine.commit({ fontSizing: { kind: 'manual', size: 26 } })
    flushFrame()
    expect(Math.min(...drawnText.map(entry => entry.alpha))).toBeLessThan(resting / 2)
  })
})

test('a glide covers the same ground in the same time however long each frame takes to arrive', () => {
  const source = Array.from({ length: 40 }, (_, index) => `Sentence ${index} fills a line of its own here.`).join('\n')
  const yAfter = (framesPerStep: number) => {
    let y = 0
    withCanvas(source, ({ engine, flushFrame, drawnText }) => {
      for (let i = 0; i < 200; i++) flushFrame()
      engine.setSentence(20)
      for (let i = 0; i < 6; i++) {
        flushFrame()
        for (let j = 1; j < framesPerStep; j++) engine.setFocusStyle('gray')
      }
      y = drawnText.findLast(entry => entry.text.startsWith('Sentence'))!.y
    })
    return y
  }
  expect(yAfter(1)).toBe(yAfter(3))
})

test('opening another document in another font does not pin its first sentence to a stale place', () => {
  const next = 'A short opening line. ' + Array.from({ length: 30 }, (_, index) => `Sentence ${index} goes on for a while here.`).join(' ')
  withCanvas('Old text here. More old text.', ({ engine, flushFrame, drawnText }) => {
    flushFrame()
    const model = parseMarkdownText(next)
    engine.commit({ model, fontFamily: 'Other', scope: { mode: 'full', paragraphBreakRows: 1 } })
    engine.setSentence(1, { snap: true })
    drawnText.length = 0
    flushFrame()
    const first = drawnText.find(entry => entry.text.startsWith('Sentence'))!
    const opening = drawnText.find(entry => entry.text.startsWith('A'))!
    expect(first.y).toBe(opening.y)
  })
})

test('opening a short document while zoomed out returns to reading size', () => {
  const long = Array.from({ length: 400 }, (_, index) => `Sentence ${index} fills a line of its own here.`).join('\n\n')
  withCanvas(long, ({ engine, flushFrame }) => {
    flushFrame()
    engine.toggleOverview()
    expect(engine.getZoom()).toBeLessThan(0.5)
    engine.commit({ model: parseMarkdownText('Two short sentences. Right here.') })
    expect(engine.getZoom()).toBe(1)
  })
})

const chapters = (count: number, paragraphs: number) => Array.from({ length: count }, (_, chapter) =>
  `## Part ${'abcdefghijklmnopqrstuvwxyz'[chapter % 26]}${chapter}\n\n` + Array.from({ length: paragraphs }, (_, paragraph) =>
    ['Rain', 'Wind', 'Snow', 'Fog', 'Hail', 'Sun'].map(name => `${name} came over the hill and stayed a while in chapter ${'abcdefghijklmnopqrstuvwxyz'[chapter % 26]} part ${'abcdefghijklmnopqrstuvwxyz'[paragraph % 26]}.`).join(' ')).join('\n\n')).join('\n\n')

test('zooming all the way out lays a long text out as side-by-side columns that fit and fill the window', () => {
  withCanvas(chapters(30, 12), ({ engine, flushFrame, focusSentence, screenBars }) => {
    focusSentence(40)
    flushFrame()
    engine.toggleOverview()
    for (let i = 0; i < 300; i++) flushFrame()
    screenBars.length = 0
    engine.setFocusStyle('gray')
    flushFrame()

    const left = Math.min(...screenBars.map(bar => bar.x))
    const right = Math.max(...screenBars.map(bar => bar.x + bar.width))
    const top = Math.min(...screenBars.map(bar => bar.y))
    const bottom = Math.max(...screenBars.map(bar => bar.y + bar.height))
    expect(left).toBeGreaterThanOrEqual(0)
    expect(right).toBeLessThanOrEqual(1024)
    expect(top).toBeGreaterThanOrEqual(0)
    expect(bottom).toBeLessThanOrEqual(600)
    expect(right - left).toBeGreaterThan(700)
    expect(Math.abs((left + right) / 2 - 512)).toBeLessThan(40)
    expect(new Set(screenBars.map(bar => Math.round(bar.x / 20))).size).toBeGreaterThan(8)
  })
})

test('a click in a far column of the map moves the focus there and zooming back in returns it to the middle', () => {
  withCanvas(chapters(30, 12), ({ engine, flushFrame, focusSentence, click, drawnText }) => {
    focusSentence(40)
    flushFrame()
    engine.toggleOverview()
    for (let i = 0; i < 300; i++) flushFrame()
    click(150, 300)
    const early = engine.getGlobalSentence()!
    for (let i = 0; i < 300; i++) flushFrame()
    click(900, 300)
    const late = engine.getGlobalSentence()!
    expect(late - early).toBeGreaterThan(engine.getModel().sentenceCount / 3)

    engine.setZoom(1)
    for (let i = 0; i < 400; i++) flushFrame()
    drawnText.length = 0
    engine.setFocusStyle('highlight')
    flushFrame()
    const focused = drawnText.filter(entry => entry.alpha === 1).map(entry => entry.y)
    expect(focused.length).toBeGreaterThan(0)
    expect(Math.abs((Math.min(...focused) + Math.max(...focused)) / 2 - 300)).toBeLessThan(40)
  })
})

test('the focused sentence does not move sideways or up and down while the text shrinks to bars', () => {
  withCanvas(chapters(30, 12), ({ engine, flushFrame, focusSentence, screenBars }) => {
    focusSentence(400)
    flushFrame()
    const centres: number[][] = []
    for (const zoom of [0.36, 0.3]) {
      engine.setZoom(zoom)
      for (let i = 0; i < 300; i++) flushFrame()
      screenBars.length = 0
      engine.setFocusStyle(zoom === 0.3 ? 'highlight' : 'gray')
      flushFrame()
      const strongest = Math.max(...screenBars.map(bar => bar.alpha))
      const focus = screenBars.filter(bar => bar.alpha === strongest)
      centres.push([Math.min(...focus.map(bar => bar.x)), (Math.min(...focus.map(bar => bar.y)) + Math.max(...focus.map(bar => bar.y + bar.height))) / 2])
    }
    expect(Math.abs(centres[0][1] - centres[1][1])).toBeLessThan(1)
    expect(Math.abs(centres[0][1] - 300)).toBeLessThan(30)
    expect(Math.abs((centres[0][0] - 512) / 0.36 - (centres[1][0] - 512) / 0.3)).toBeLessThan(1)
  })
})

test('a text that already fits one screen as bars stays a single column', () => {
  withCanvas(chapters(3, 4), ({ engine, flushFrame, screenBars }) => {
    flushFrame()
    engine.toggleOverview()
    for (let i = 0; i < 300; i++) flushFrame()
    screenBars.length = 0
    engine.setFocusStyle('highlight')
    flushFrame()
    const left = Math.min(...screenBars.map(bar => bar.x))
    const right = Math.max(...screenBars.map(bar => bar.x + bar.width))
    expect(right - left).toBeLessThan(730)
  })
})

test('in the map, stepping a column lands at the same height one column over, and scrolling moves on by distance', () => {
  withCanvas(chapters(30, 12), ({ engine, flushFrame, focusSentence, screenBars }) => {
    focusSentence(300)
    flushFrame()
    expect(engine.stepColumn(1)).toBe(false)
    engine.toggleOverview()
    for (let i = 0; i < 300; i++) flushFrame()
    const tick = () => {
      screenBars.length = 0
      engine.setFocusStyle('gray')
      for (let i = 0; i < 300; i++) flushFrame()
      engine.setFocusStyle('highlight')
      flushFrame()
      const focus = screenBars.filter(bar => bar.alpha === 1 && bar.width < 4)
      return focus[focus.length - 1]
    }
    const before = tick()
    const start = engine.getGlobalSentence()!
    expect(engine.stepColumn(1)).toBe(true)
    const after = tick()
    expect(engine.getGlobalSentence()!).toBeGreaterThan(start + 20)
    expect(after.x - before.x).toBeGreaterThan(20)
    expect(Math.abs(after.y - before.y)).toBeLessThan(12)

    const here = engine.getGlobalSentence()!
    engine.scrollMap(40)
    expect(engine.getGlobalSentence()!).toBeGreaterThan(here)
    engine.scrollMap(-80)
    expect(engine.getGlobalSentence()!).toBeLessThan(here)
  })
})

test('a very large text draws its map as paragraph blocks, far fewer marks than lines', () => {
  withCanvas(chapters(240, 40), ({ engine, flushFrame, bars }) => {
    flushFrame()
    engine.toggleOverview()
    for (let i = 0; i < 300; i++) flushFrame()
    bars.length = 0
    engine.setFocusStyle('highlight')
    flushFrame()
    const paragraphs = 240 * 41
    expect(bars.length).toBeGreaterThan(paragraphs * 0.9)
    expect(bars.length).toBeLessThan(paragraphs * 1.3)
  })
})

test('showing one paragraph fades the others out and moves nothing', () => {
  const source = ['Rain', 'Wind', 'Snow', 'Fog', 'Hail', 'Sun', 'Frost', 'Mist'].map(name =>
    `${name} came over the hill. ${name} stayed a while longer. ${name} left before morning came.`).join('\n\n')
  withCanvas(source, ({ engine, flushFrame, focusSentence, drawnText }) => {
    focusSentence(13)
    for (let i = 0; i < 200; i++) flushFrame()
    let gray = false
    const draw = () => {
      drawnText.length = 0
      gray = !gray
      engine.setFocusStyle(gray ? 'gray' : 'highlight')
      flushFrame()
      return { hail: drawnText.find(entry => entry.text.startsWith('Hail'))!, fog: drawnText.some(entry => entry.text.startsWith('Fog')) }
    }
    const before = draw()
    expect(before.fog).toBe(true)

    engine.setIsolate(true)
    const first = draw()
    expect(first.fog).toBe(true)
    expect(first.hail.y).toBe(before.hail.y)
    for (let i = 0; i < 120; i++) flushFrame()
    const alone = draw()
    expect(alone.fog).toBe(false)
    expect(alone.hail.x).toBe(before.hail.x)
    expect(alone.hail.y).toBe(before.hail.y)

    engine.setIsolate(false)
    for (let i = 0; i < 120; i++) flushFrame()
    const back = draw()
    expect(back.fog).toBe(true)
    expect(back.hail.y).toBe(before.hail.y)
  })
})

test('a swipe moves the text by exactly its distance, hands focus to the middle sentence, then centres it', () => {
  const source = Array.from({ length: 40 }, (_, i) =>
    `${['Rain', 'Wind', 'Snow', 'Fog', 'Hail'][i % 5]} number ${'x'.repeat(i + 1)} came over the far hill and stayed a long while before leaving.`).join('\n\n')
  withCanvas(source, ({ engine, flushFrame, focusSentence, drawnText }) => {
    focusSentence(10)
    for (let i = 0; i < 200; i++) flushFrame()
    const marker = `${'x'.repeat(11)} `
    const yOf = () => {
      drawnText.length = 0
      flushFrame()
      return drawnText.find(entry => entry.text === marker)!.y
    }
    engine.scrollBy(0.5, true)
    const before = yOf()

    expect(engine.scrollBy(30, true)).toBe(true)
    expect(yOf()).toBeCloseTo(before - 30, 5)

    for (let i = 0; i < 6; i++) engine.scrollBy(30, true)
    const moved = engine.getGlobalSentence()!
    expect(moved).toBeGreaterThan(10)
    expect(yOf()).toBeCloseTo(before - 210, 5)

    for (let i = 0; i < 300; i++) flushFrame()
    expect(engine.getGlobalSentence()).toBe(moved)
    drawnText.length = 0
    engine.setFocusStyle('highlight')
    flushFrame()
    const settled = drawnText.find(entry => entry.text === `${'x'.repeat(moved + 1)} `)!
    expect(Math.abs(settled.y - before)).toBeLessThan(30)
  })
})

test('the map names each chapter once, over its first column, and never runs a name into the next chapter', () => {
  withCanvas(chapters(6, 60), ({ engine, flushFrame, focusSentence, drawnText }) => {
    focusSentence(40)
    flushFrame()
    engine.toggleOverview()
    for (let i = 0; i < 300; i++) flushFrame()
    drawnText.length = 0
    engine.setFocusStyle('gray')
    flushFrame()

    const labels = drawnText.filter(entry => entry.text.startsWith('Part ')).sort((a, b) => a.x - b.x)
    expect(labels).toHaveLength(6)
    for (let i = 1; i < labels.length; i++) {
      const width = (labels[i - 1].text.length) * 11 / 2
      expect(labels[i - 1].x + width).toBeLessThanOrEqual(labels[i].x)
    }
    expect(drawnText.some(entry => entry.text.startsWith('… '))).toBe(false)
  })
})

test('gathering a search keeps only the matching sentences in book order, leaves the one being read in the middle, and unfolds back', () => {
  const filler = Array.from({ length: 40 }, (_, i) => `Plain sentence number ${i} says nothing much.`).join(' ')
  const source = `${filler} The otter swam. ${filler} An otter slept here. ${filler} Otters play.`
  withCanvas(source, ({ engine, flushFrame, drawnText, bars }) => {
    const hits = engine.setSearch('otter')
    expect(hits).toEqual([40, 81, 122])
    engine.setSentence(81, { snap: true })
    for (let i = 0; i < 5; i++) flushFrame()
    drawnText.length = 0
    flushFrame()
    engine.setFocusStyle('highlight')
    flushFrame()
    const before = drawnText.filter(entry => entry.text === 'slept ').at(-1)!.y

    expect(engine.setThread(hits)).toBe(true)
    expect(engine.getGlobalSentence()).toBe(81)
    for (let i = 0; i < 80; i++) flushFrame()
    drawnText.length = 0
    bars.length = 0
    engine.setFocusStyle('gray')
    flushFrame()
    const words = new Set(drawnText.map(entry => entry.text.trim()))
    expect(words.has('swam.') && words.has('slept') && words.has('play.')).toBe(true)
    expect(words.has('Plain')).toBe(false)
    expect(drawnText.filter(entry => entry.text === 'slept ').at(-1)!.y).toBeCloseTo(before, 0)
    expect(drawnText.find(entry => entry.text.trim() === 'swam.')!.y).toBeLessThan(before)
    expect(bars.filter(bar => bar.height === 1)).toHaveLength(2)

    expect(engine.nextSentence()).toBe('ok')
    expect(engine.getGlobalSentence()).toBe(122)
    expect(engine.nextSentence()).toBe('wrap')

    engine.setThread(null)
    expect(engine.getGlobalSentence()).toBe(122)
    for (let i = 0; i < 80; i++) flushFrame()
    drawnText.length = 0
    engine.setFocusStyle('highlight')
    flushFrame()
    expect(drawnText.some(entry => entry.text.trim() === 'Plain')).toBe(true)
  })
})

test('zoomed out, the sentence being read stays readable in one place at the top', () => {
  withCanvas(chapters(30, 12), ({ engine, flushFrame, focusSentence, drawnText }) => {
    focusSentence(40)
    flushFrame()
    engine.toggleOverview()
    for (let i = 0; i < 300; i++) flushFrame()
    drawnText.length = 0
    engine.setFocusStyle('gray')
    flushFrame()
    const shown = drawnText.filter(entry => entry.y < 60 && !entry.text.startsWith('Part'))
    expect(shown.map(entry => entry.text).join(' ')).toContain('came over the hill')
    expect(shown.every(entry => entry.alpha === 1)).toBe(true)
  })
})

test('a gathered thread names the chapter each time it enters a new one, and still becomes a map when zoomed out', () => {
  const source = chapters(30, 12)
  withCanvas(source, ({ engine, flushFrame, drawnText, screenBars }) => {
    const hits = engine.setSearch('Fog')
    engine.setThread(hits)
    for (let i = 0; i < 80; i++) flushFrame()
    drawnText.length = 0
    engine.setFocusStyle('gray')
    flushFrame()
    const names = drawnText.filter(entry => entry.text.startsWith('Part ')).map(entry => entry.text)
    expect(names[0]).toBe('Part a0')
    expect(new Set(names).size).toBe(names.length)

    engine.toggleOverview()
    for (let i = 0; i < 300; i++) flushFrame()
    screenBars.length = 0
    engine.setFocusStyle('highlight')
    flushFrame()
    expect(new Set(screenBars.map(bar => Math.round(bar.x / 20))).size).toBeGreaterThan(3)
    expect(Math.max(...screenBars.map(bar => bar.y + bar.height))).toBeLessThanOrEqual(600)
  })
})

test('unfolding a thread puts every word back where it was, and still does after the width changed inside the thread', () => {
  const source = chapters(8, 6)
  withCanvas(source, ({ engine, flushFrame, setMaxWidth }) => {
    const words = engine.getModel().words
    const place = () => {
      engine.inspect().placeAll()
      return words.map(w => `${w.targetX},${w.targetY}`).join(' ')
    }
    const before = place()
    const hits = engine.setSearch('Fog')
    engine.setThread(hits)
    flushFrame()
    expect(place()).not.toBe(before)
    engine.setThread(engine.setSearch('Hail'))
    engine.setThread(null)
    expect(place()).toBe(before)

    engine.setThread(hits)
    setMaxWidth(500)
    engine.setThread(null)
    const narrow = place()
    engine.setThread(hits)
    engine.setThread(null)
    expect(place()).toBe(narrow)
    setMaxWidth(720)
    expect(place()).toBe(before)
  })
})

test('each marked sentence gets one tick in the left margin at reading size, as bars, and on the map, at least three pixels on screen', () => {
  withCanvas(chapters(30, 12), ({ engine, flushFrame, focusSentence, screenBars, drawnText }) => {
    focusSentence(40)
    flushFrame()
    const ticks = (marks: number[]) => {
      engine.setMarks([])
      screenBars.length = 0
      flushFrame()
      const plain = new Set(screenBars.map(bar => `${bar.x},${bar.y},${bar.width},${bar.height}`))
      engine.setMarks(marks)
      screenBars.length = 0
      drawnText.length = 0
      flushFrame()
      return screenBars.filter(bar => !plain.has(`${bar.x},${bar.y},${bar.width},${bar.height}`))
    }

    const reading = ticks([41, 39, 99999])
    expect(reading).toHaveLength(2)
    const textLeft = Math.min(...drawnText.filter(entry => entry.text.trim() === 'came').map(entry => entry.x))
    for (const tick of reading) {
      expect(tick.x + tick.width).toBeLessThan(textLeft)
      expect(tick.width).toBeCloseTo(3, 5)
      expect(tick.height).toBeGreaterThan(tick.width)
    }
    expect(reading[0].y).toBeLessThan(reading[1].y)

    engine.setZoom(0.2)
    for (let i = 0; i < 300; i++) flushFrame()
    const bars = ticks([39, 41, 44])
    expect(bars).toHaveLength(3)
    for (const tick of bars) expect(Math.min(tick.width, tick.height)).toBeGreaterThanOrEqual(3 - 1e-6)

    engine.setZoom(0)
    for (let i = 0; i < 300; i++) flushFrame()
    expect(engine.inMap()).toBe(true)
    const map = ticks([39, 41, engine.getModel().sentenceCount - 20])
    expect(map).toHaveLength(3)
    for (const tick of map) expect(Math.min(tick.width, tick.height)).toBeGreaterThanOrEqual(3 - 1e-6)
    expect(Math.abs(map[2].x - map[0].x)).toBeGreaterThan(100)

    engine.setZoom(1)
    for (let i = 0; i < 300; i++) flushFrame()
    engine.setThread([39, 44, 50])
    for (let i = 0; i < 80; i++) flushFrame()
    expect(ticks([39, 41, 50])).toHaveLength(2)
  })
})
