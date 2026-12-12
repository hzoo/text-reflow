import { expect, test } from 'bun:test'
import { markdownToParagraphs, parseDocument, parseMarkdownText, type DocumentModel, type Word } from './document'
import { createEngine } from './engine'
import { layoutReaderPixels } from './layouts'
import { concordance } from './concordance'

function withCanvas(source: string | DocumentModel, run: (fixture: {
  engine: ReturnType<typeof createEngine>
  flushFrame: () => void
  pendingTimers: () => number
  resize: (width: number, height?: number) => void
  setMaxWidth: (width: number) => void
  focusSentence: (index: number) => void
  click: (x: number, y: number, detail?: number) => void
  doubleClick: (x: number, y: number, between?: () => void) => void
  move: (x: number, y: number) => void
  paintErrors: string[]
  paintCalls: () => number
  images: TestImage[]
  drawnImages: { width: number; height: number }[]
  drawnText: { text: string; x: number; y: number; alpha: number }[]
  screenText: { text: string; x: number; y: number; alpha: number }[]
  openedUrls: string[]
  scales: number[]
  bars: { x: number; y: number; width: number; height: number; alpha: number }[]
  screenBars: { x: number; y: number; width: number; height: number; alpha: number }[]
  shots: number[]
  inked: Ink[]
}) => void) {
  const images: TestImage[] = []
  const drawnImages: { width: number; height: number }[] = []
  const drawnText: { text: string; x: number; y: number; alpha: number }[] = []
  const screenText: { text: string; x: number; y: number; alpha: number }[] = []
  const openedUrls: string[] = []
  const scales: number[] = []
  const bars: { x: number; y: number; width: number; height: number; alpha: number }[] = []
  const shots: number[] = []
  const inked: Ink[] = []
  const screenBars: { x: number; y: number; width: number; height: number; alpha: number }[] = []
  const paintErrors: string[] = []
  let paintCalls = 0
  const finite = (call: string, ...values: number[]) => {
    if (!values.every(Number.isFinite) && paintErrors.length < 20) paintErrors.push(`${call}(${values.join(', ')})`)
  }
  let matrix = { k: 1, x: 0, y: 0 }
  const saved: typeof matrix[] = []
  const frames = new Map<number, FrameRequestCallback>()
  const timers = new Map<number, () => void>()
  const listeners = new Map<string, (event?: { offsetX: number; offsetY: number; detail?: number }) => void>()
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
    fillStyle: '',
    globalAlpha: 1,
    measureText(text: string) {
      const fontSize = Number(this.font.match(/(\d+)px/)?.[1] ?? 18)
      const narrowCharacters = text.split('i').length - 1
      return { width: (text.length - narrowCharacters / 2) * fontSize / 2 }
    },
    clearRect() {}, strokeRect() {}, beginPath() {}, rect() {}, clip() {},
    setTransform() { matrix = { k: 1, x: 0, y: 0 } },
    save() { saved.push({ ...matrix }) },
    restore() { matrix = saved.pop() ?? matrix },
    translate(x: number, y: number) { matrix = { k: matrix.k, x: matrix.x + x * matrix.k, y: matrix.y + y * matrix.k } },
    scale(x: number) { scales.push(x); matrix = { ...matrix, k: matrix.k * x } },
    fillRect(x: number, y: number, width: number, height: number) {
      paintCalls++
      this.bar(x, y, width, height)
    },
    bar(x: number, y: number, width: number, height: number) {
      finite('fillRect', x, y, width, height)
      bars.push({ x, y, width, height, alpha: this.globalAlpha })
      screenBars.push({ x: matrix.x + x * matrix.k, y: matrix.y + y * matrix.k, width: width * matrix.k, height: height * matrix.k, alpha: this.globalAlpha })
      inked.push({ text: null, x: matrix.x + x * matrix.k, y: matrix.y + y * matrix.k, width: width * matrix.k, height: height * matrix.k, alpha: this.globalAlpha, style: this.fillStyle, k: matrix.k })
    },
    fill(path: TestPath) {
      paintCalls++
      for (const [x, y, width, height] of path.rects) this.bar(x, y, width, height)
    },
    fillText(text: string, x: number, y: number) {
      finite('fillText', x, y)
      drawnText.push({ text, x, y, alpha: this.globalAlpha })
      screenText.push({ text, x: matrix.x + x * matrix.k, y: matrix.y + y * matrix.k, alpha: this.globalAlpha })
      const size = Number(this.font.match(/(\d+)px/)?.[1] ?? 18)
      inked.push({ text, x: matrix.x + x * matrix.k, y: matrix.y + y * matrix.k, width: this.measureText(text).width * matrix.k, height: size * matrix.k, alpha: this.globalAlpha, style: this.fillStyle, k: matrix.k })
    },
    drawImage(image: unknown, ...place: number[]) {
      finite('drawImage', ...place)
      if (image instanceof TestShot) shots.push(this.globalAlpha)
      else drawnImages.push({ width: place[2], height: place[3] })
    },
  }
  const canvas = {
    style: {},
    ownerDocument: { createElement: () => new TestShot() },
    getContext: () => context,
    addEventListener: testWindow.addEventListener,
    removeEventListener: testWindow.removeEventListener,
  } as unknown as HTMLCanvasElement

  const globals = {
    window: testWindow,
    Image: class extends TestImage { constructor() { super(); images.push(this) } },
    Path2D: TestPath,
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
    const instance = createEngine({ canvas, words: typeof source === 'string' ? parseMarkdownText(source) : source })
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
      click: (offsetX, offsetY, detail = 1) => listeners.get('click')?.({ offsetX, offsetY, detail }),
      doubleClick: (offsetX, offsetY, between) => {
        listeners.get('click')?.({ offsetX, offsetY, detail: 1 })
        between?.()
        listeners.get('click')?.({ offsetX, offsetY, detail: 2 })
        listeners.get('dblclick')?.({ offsetX, offsetY, detail: 2 })
      },
      move: (offsetX, offsetY) => listeners.get('mousemove')?.({ offsetX, offsetY }),
      paintErrors,
      paintCalls: () => paintCalls,
      images,
      drawnImages,
      drawnText,
      screenText,
      openedUrls,
      scales,
      bars,
      screenBars,
      shots,
      inked,
    })
  } finally {
    engine?.destroy()
    for (const [key, descriptor] of Object.entries(originals)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
}

type Ink = { text: string | null; x: number; y: number; width: number; height: number; alpha: number; style: string; k: number }

class TestPath {
  static made = 0
  constructor() { TestPath.made++ }
  rects: [number, number, number, number][] = []
  rect(x: number, y: number, width: number, height: number) { this.rects.push([x, y, width, height]) }
}

class TestShot {
  width = 0
  height = 0
  getContext() { return { clearRect() {}, drawImage() {} } }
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
    engine.onStateChange = (_style, sentence) => focused.push(sentence)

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
    engine.onStateChange = (_style, sentence) => focused.push(sentence)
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
    engine.onStateChange = (_style, sentence) => focused.push(sentence)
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
    expect(engine.setSearch('apple').sentences).toEqual([0, 2, 3])
    expect(engine.setSearch('far apples').sentences).toEqual([3])
    expect(engine.setSearch('zebra').sentences).toEqual([])

    engine.setSearch('tree')
    drawnText.length = 0
    bars.length = 0
    flushFrame()
    expect(bars).toHaveLength(1)
    expect(drawnText.filter(entry => entry.text === 'tree ').at(-1)!.alpha).toBe(1)

    expect(engine.setSearch('  ').sentences).toEqual([])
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
    focusSentence(13)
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

test('moving the pointer over a settled map repaints its bars in far fewer calls than it has lines, without rebuilding them', () => {
  withCanvas(chapters(30, 12), ({ engine, flushFrame, focusSentence, move, screenBars, paintCalls }) => {
    focusSentence(40)
    flushFrame()
    engine.toggleOverview()
    for (let i = 0; i < 300; i++) flushFrame()
    screenBars.length = 0
    engine.setFocusStyle('gray')
    flushFrame()
    const painted = screenBars.map(bar => `${bar.x},${bar.y},${bar.width},${bar.height}`)
    const made = TestPath.made
    for (let i = 0; i < 20; i++) {
      move(60 + i * 45, 80 + (i * 97) % 440)
      const before = paintCalls()
      flushFrame()
      expect(paintCalls() - before).toBeLessThan(painted.length / 4)
    }
    screenBars.length = 0
    engine.setFocusStyle('gray')
    flushFrame()
    expect(painted.length).toBeGreaterThan(200)
    expect(TestPath.made).toBe(made)
    expect(screenBars.map(bar => `${bar.x},${bar.y},${bar.width},${bar.height}`)).toEqual(expect.arrayContaining(painted))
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

test('from reading size until words turn to bars, zoom scales one fixed sheet of strips about the middle: nothing on the sheet moves or changes and no two readable words overlap', () => {
  const cases = [[numbered, 2400, 600, 150], [chapters(30, 12), 2400, 900, 400], [chapters(30, 12), 2400, 900, 12], [chapters(30, 12), 1440, 900, 400]] as const
  for (const [source, width, height, sentence] of cases) {
    withCanvas(source, ({ engine, flushFrame, focusSentence, resize, inked, shots }) => {
      resize(width, height)
      focusSentence(sentence)
      for (let i = 0; i < 200; i++) flushFrame()
      const { barsZoom } = engine.inspect()
      const sheet = new Map<string, string>()
      const lines = new Map<number, string>()
      let sides = 0
      let frames = 0
      const frame = () => {
        inked.length = 0
        engine.setFocusStyle('gray')
        flushFrame()
        expect(engine.inspect().mapMix).toBe(0)
        const words = inked.filter(ink => ink.text !== null && ink.alpha > 0.02 && !(ink.k === 1 && ink.height === 15))
        frames++
        for (const ink of words) {
          const at = `${Math.round((ink.x - width / 2) / ink.k * 20)},${Math.round((ink.y - height / 2) / ink.k * 20)}`
          const known = sheet.get(at)
          if (known === undefined) sheet.set(at, ink.text!)
          else expect(ink.text).toBe(known)
          const line = ink.text!.match(/^Line (\d+) /)
          if (line) {
            const was = lines.get(Number(line[1]))
            if (was === undefined) lines.set(Number(line[1]), at)
            else expect(at).toBe(was)
            if (Math.abs(ink.x - width / 2) / ink.k > 500) sides++
          }
        }
        words.sort((a, b) => a.y - b.y)
        for (let i = 0; i < words.length; i++) {
          const a = words[i]
          for (let j = i + 1; j < words.length && words[j].y < a.y + a.height - 0.5; j++) {
            const b = words[j]
            expect(a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5).toBe(false)
          }
        }
      }
      frame()
      for (let z = 0.97; z > barsZoom; z *= 0.97) {
        engine.setZoom(z)
        frame()
      }
      for (let i = 0; i < 100; i++) frame()
      for (let z = engine.getZoom() * 1.05; z < 1.05; z *= 1.05) {
        engine.setZoom(z)
        frame()
      }
      for (let i = 0; i < 100; i++) frame()
      expect(frames).toBeGreaterThan(200)
      expect(sheet.size).toBeGreaterThan(200)
      expect(shots).toEqual([])
      if (source === numbered) expect(sides).toBeGreaterThan(100)
    })
  }
})

test('the sentence being read never travels: it shrinks in place to a bar that fades where it is while its mark fades in where the already centred map puts it, and zooming back reverses it', () => {
  for (const [width, height, sentence] of [[2400, 1200, 12], [1440, 900, 400], [2400, 1200, 1500]]) {
    withCanvas(chapters(30, 12), ({ engine, flushFrame, focusSentence, resize, inked }) => {
      resize(width, height)
      focusSentence(sentence)
      for (let i = 0; i < 200; i++) flushFrame()
      const focusMarks = () => {
        inked.length = 0
        engine.setFocusStyle('highlight')
        flushFrame()
        return inked.filter(ink => ink.style === '#4f46e5').map(ink => ({
          at: `${ink.text ?? ''}@${Math.round((ink.x - width / 2) / ink.k * 20)},${Math.round((ink.y + (ink.text ? 0 : ink.height / 2) - height / 2) / ink.k * 20)}`,
          alpha: ink.alpha,
        }))
      }
      const settle = (zoom: number) => {
        engine.setZoom(zoom)
        for (let i = 0; i < 200; i++) flushFrame()
        return new Set(focusMarks().map(mark => mark.at))
      }
      const { barsZoom, minZoom } = engine.inspect()
      const words = settle(1)
      const bars = settle(barsZoom * 0.999)
      const map = settle(minZoom)
      expect(engine.inspect().mapMix).toBe(1)
      expect(words.size).toBeGreaterThan(3)
      expect(bars.size).toBeGreaterThan(0)
      expect(map.size).toBeGreaterThan(0)
      settle(1)
      let dissolving = 0
      const frame = () => {
        const marks = focusMarks()
        const mix = engine.inspect().mapMix
        let sheet = 0
        let onMap = 0
        for (const mark of marks) {
          if (map.has(mark.at) && mix > 0) {
            expect(mark.alpha).toBeLessThanOrEqual(mix + 1e-9)
            onMap = Math.max(onMap, mark.alpha)
          } else {
            expect(words.has(mark.at) || bars.has(mark.at)).toBe(true)
            expect(mark.alpha).toBeLessThanOrEqual(1 - mix + 1e-9)
            sheet = Math.max(sheet, mark.alpha)
          }
        }
        if (mix > 0 && mix < 1 && sheet > 0 && onMap > 0) {
          dissolving++
          expect(sheet + onMap).toBeCloseTo(1, 9)
        }
      }
      for (let z = 0.97; z > minZoom; z *= 0.97) {
        engine.setZoom(z)
        frame()
      }
      for (let i = 0; i < 100; i++) frame()
      for (let z = minZoom * 1.03; z < 1.03; z *= 1.03) {
        engine.setZoom(z)
        frame()
      }
      for (let i = 0; i < 100; i++) frame()
      engine.toggleOverview()
      for (let i = 0; i < 150; i++) frame()
      engine.toggleOverview()
      for (let i = 0; i < 150; i++) frame()
      expect(dissolving).toBeGreaterThan(10)
    })
  }
})

test('what the zoom into the map paints depends only on the zoom on screen: a fast zoom, a slow one and the way back paint the same frame at the same zoom, and nothing is pasted from an earlier frame', () => {
  const paint = (screenText: { text: string; x: number; y: number; alpha: number }[], screenBars: { x: number; y: number; width: number; height: number; alpha: number }[]) =>
    JSON.stringify([screenText.map(e => [e.text, e.x.toFixed(6), e.y.toFixed(6), e.alpha.toFixed(9)]), screenBars.map(b => [b.x.toFixed(6), b.y.toFixed(6), b.width.toFixed(6), b.height.toFixed(6), b.alpha.toFixed(9)])])
  const fast: { k: number; mix: number; painted: string }[] = []
  for (const [width, height] of [[1024, 600], [1440, 900], [2400, 1200]]) {
    fast.length = 0
    withCanvas(chapters(30, 12), ({ engine, flushFrame, focusSentence, resize, screenText, screenBars, scales, shots }) => {
      resize(width, height)
      focusSentence(400)
      for (let i = 0; i < 200; i++) flushFrame()
      engine.setFocusStyle('gray')
      engine.setZoom(0)
      for (let i = 0; i < 120; i++) {
        screenText.length = 0
        screenBars.length = 0
        const drawn = scales.length
        flushFrame()
        if (scales.length > drawn) fast.push({ k: scales.at(-1)!, mix: engine.inspect().mapMix, painted: paint(screenText, screenBars) })
      }
      expect(fast.length).toBeGreaterThan(40)
      expect(shots).toEqual([])
    })
    expect(fast.filter(f => f.mix > 0 && f.mix < 1).length).toBeGreaterThan(4)
    withCanvas(chapters(30, 12), ({ engine, flushFrame, focusSentence, resize, screenText, screenBars, shots }) => {
      resize(width, height)
      focusSentence(400)
      for (let i = 0; i < 200; i++) flushFrame()
      engine.setFocusStyle('gray')
      const samples = fast.filter((f, i) => i % 4 === 1 || (f.mix > 0 && f.mix < 1))
      samples.forEach((sample, i) => {
        engine.setZoom(i % 2 ? 1 : 0)
        for (let j = 0; j < 100; j++) flushFrame()
        engine.setZoom(sample.k)
        for (let j = 0; j < 100; j++) flushFrame()
        screenText.length = 0
        screenBars.length = 0
        engine.setFocusStyle('gray')
        flushFrame()
        expect(engine.inspect().mapMix).toBe(sample.mix)
        expect(paint(screenText, screenBars)).toBe(sample.painted)
      })
      expect(shots).toEqual([])
    })
  }
})

test('a trackpad sweep into the map and back moves the sentence being read and the chapter labels only as far as each zoom step explains, and not at all while the zoom rests', () => {
  for (const [width, height, sentence] of [[1440, 900, 400], [1440, 900, 12], [2400, 1200, 1500]]) {
    withCanvas(chapters(30, 12), ({ engine, flushFrame, focusSentence, resize, screenText, screenBars, scales }) => {
      resize(width, height)
      focusSentence(sentence)
      for (let i = 0; i < 200; i++) flushFrame()
      let dissolving = 0
      let previous: { k: number; anchor: { x: number; y: number } | null; marks: Map<string, { x: number; y: number }> } | null = null
      const frame = () => {
        screenText.length = 0
        screenBars.length = 0
        engine.setFocusStyle('gray')
        flushFrame()
        const k = scales.at(-1)!
        const mix = engine.inspect().mapMix
        if (mix > 0 && mix < 1) dissolving++
        const focus = screenBars.filter(bar => bar.alpha === 1 && bar.width > 4)
        const anchor = focus.length ? { x: Math.min(...focus.map(bar => bar.x)), y: Math.min(...focus.map(bar => bar.y)) } : null
        const marks = new Map(screenText.filter(entry => entry.alpha > 0.5 && entry.y < 200).map(entry => [entry.text, { x: entry.x, y: entry.y }]))
        if (previous) {
          const step = Math.abs(Math.log(k / previous.k))
          const allowed = (width + height) * 3 * step + 0.5
          const pairs: [{ x: number; y: number }, { x: number; y: number }][] = []
          if (anchor && previous.anchor) pairs.push([previous.anchor, anchor])
          for (const [text, at] of marks) {
            const was = previous.marks.get(text)
            if (was) pairs.push([was, at])
          }
          for (const [was, at] of pairs) {
            expect(Math.hypot(at.x - was.x, at.y - was.y)).toBeLessThanOrEqual(allowed)
          }
        }
        previous = { k, anchor, marks }
      }
      const { minZoom, barsZoom } = engine.inspect()
      const floor = minZoom / 4
      const walk = (to: number, ratio: number) => {
        let z = engine.getZoom()
        while ((ratio < 1 ? z > to : z < to)) {
          z *= ratio
          engine.setZoom(z)
          frame()
          if (Math.round(Math.log(z) * 40) % 9 === 0) for (let i = 0; i < 20; i++) frame()
          if (z === engine.getZoom()) continue
          z = engine.getZoom()
          break
        }
      }
      walk(Math.sqrt(minZoom * barsZoom) * 1.1, 0.985)
      for (let r = 0; r < 4; r++) {
        walk(engine.getZoom() * 0.8, 0.99)
        walk(engine.getZoom() * 1.12, 1.01)
      }
      walk(floor, 0.985)
      for (let i = 0; i < 60; i++) frame()
      walk(floor, 0.97)
      for (let i = 0; i < 60; i++) frame()
      walk(1, 1.015)
      for (let i = 0; i < 120; i++) frame()
      expect(engine.inspect().mapMix).toBe(0)
      expect(dissolving).toBeGreaterThan(8)
    })
  }
})

test('the settled map paints the same bars, labels, ticks, marks and preview it always did', () => {
  const maps: string[] = []
  for (const [width, height, sentence] of [[1024, 600, 40], [2400, 1200, 400], [1440, 900, 1500]]) {
    withCanvas(chapters(30, 12), ({ engine, flushFrame, focusSentence, resize, move, screenText, screenBars }) => {
      resize(width, height)
      focusSentence(sentence)
      for (let i = 0; i < 100; i++) flushFrame()
      engine.setSearch('Fog')
      engine.setMarks([sentence - 3, sentence + 5, 2000])
      engine.toggleOverview()
      for (let i = 0; i < 300; i++) flushFrame()
      move(width * 0.3, height * 0.5)
      for (let i = 0; i < 300; i++) flushFrame()
      screenText.length = 0
      screenBars.length = 0
      engine.setFocusStyle('gray')
      flushFrame()
      const round = (n: number) => Math.round(n * 100) / 100
      maps.push(JSON.stringify([
        screenText.map(e => [e.text, round(e.x), round(e.y), round(e.alpha)]),
        screenBars.map(b => [round(b.x), round(b.y), round(b.width), round(b.height), round(b.alpha)]),
      ]))
    })
  }
  for (const map of maps) expect(map.length).toBeGreaterThan(1000)
  expect(maps.map(map => Bun.hash(map).toString(36))).toMatchSnapshot()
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
    const hits = engine.setSearch('otter').sentences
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
    const hits = engine.setSearch('Fog').thread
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
    const hits = engine.setSearch('Fog').thread
    engine.setThread(hits)
    flushFrame()
    expect(place()).not.toBe(before)
    engine.setThread(engine.setSearch('Hail').thread)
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

function seeded(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const VOCAB = ['the', 'river', 'ran', 'past', 'a', 'mill', 'and', 'it', 'is', 'quiet.', 'iiii', 'Wmmmm', 'over', 'hill;', 'Mr.', 'end!', 'why?', 'stone,', 'light', 'window']

function bookMarkdown(seed: number, words: number): string {
  const r = seeded(seed)
  const pick = () => VOCAB[Math.floor(r() * VOCAB.length)]
  const out: string[] = []
  let made = 0
  while (made < words) {
    const roll = r()
    if (roll < 0.05) out.push(`# Book ${out.length} ${pick()}`)
    else if (roll < 0.12) out.push(`## Part ${out.length} ${pick()} ${pick()}`)
    else if (roll < 0.15) out.push(`![${r() < 0.5 ? '' : 'map'}](http://e.com/${Math.floor(r() * 4)}.png)`)
    else if (roll < 0.22) out.push(`- ${Array.from({ length: 2 + Math.floor(r() * 10) }, pick).join(' ')}`)
    else {
      const n = 3 + Math.floor(r() * 90)
      const para: string[] = []
      for (let i = 0; i < n; i++) {
        const w = pick()
        const style = r()
        para.push(style < 0.03 ? `**${w}**` : style < 0.06 ? `*${w}*` : style < 0.075 ? `![](http://e.com/${Math.floor(r() * 4)}.png)` : style < 0.08 ? 'super' + 'long'.repeat(10 + Math.floor(r() * 30)) : w)
      }
      out.push(para.join(' '))
      made += n
    }
  }
  return out.join('\n\n')
}

const bookModel = (markdown: string) => parseDocument(markdownToParagraphs(markdown), true)

type Inspect = ReturnType<ReturnType<typeof createEngine>['inspect']>

function oracleMismatch(info: Inspect, oracle: DocumentModel, loaded: Map<string, { w: number; h: number }>): { mismatch: string | null; compared: number } {
  const p = info.params
  if (!p) return { mismatch: null, compared: 0 }
  const words: Word[] = info.words.map(w => oracle.words[w.tokenIndex])
  const bodyPx = Math.max(1, Math.round(p.fontSize))
  const fallbackW = Math.max(1, Math.min(p.maxWidth, 360))
  const fallbackH = Math.max(p.lineH, Math.round(fallbackW * 0.6))
  for (const w of words) {
    if (w.imageUrl) {
      const size = loaded.get(w.imageUrl)
      const scale = size ? Math.min(1, p.maxWidth / size.w) : 1
      const drawW = size ? Math.round(size.w * scale) : fallbackW
      const drawH = size ? Math.round(size.h * scale) : fallbackH
      w.imageW = drawW
      w.imageH = drawH
      w.pixelWidth = Math.max(1, drawW)
      w.breakAfter = true
      w.breakAfterRows = Math.max(1, Math.ceil(drawH / p.lineH))
      continue
    }
    const tail = w.baseScale > 1.03 && w.displayText.endsWith(' ')
    const text = tail ? w.displayText.trimEnd() : w.displayText
    const raw = (text.length - (text.split('i').length - 1) / 2) / 2
    const unit = raw > 0 ? raw : 1 / 100
    w.pixelWidth = w.baseScale === 1 ? unit * bodyPx : unit * Math.max(1, Math.round(p.fontSize * w.baseScale)) + (tail ? p.spaceW : 0)
  }
  const ctx = {
    model: oracle,
    metrics: { charW: 10, lineH: p.lineH, maxCols: p.maxWidth, padX: 0, padY: 0, spaceW: p.spaceW },
    words,
    paragraphBreakRows: p.paragraphBreakRows,
    pin: p.pin,
    gapRows: p.gapRows,
  }
  const { maxRow } = layoutReaderPixels(ctx)
  if (maxRow !== info.maxRow) return { mismatch: `maxRow ${info.maxRow} vs oracle ${maxRow}`, compared: 0 }
  let compared = 0
  for (const b of info.placed) {
    for (let i = info.blockStart[b]; i < info.blockStart[b + 1]; i++) {
      const got = info.words[i]
      const want = words[i]
      if (!Object.is(got.targetX, want.targetX) || !Object.is(got.targetY, want.targetY) || !Object.is(got.pixelWidth, want.pixelWidth)) {
        return { mismatch: `word ${i} "${got.displayText}": engine (${got.targetX}, ${got.targetY}, ${got.pixelWidth}) oracle (${want.targetX}, ${want.targetY}, ${want.pixelWidth})`, compared }
      }
      compared++
    }
  }
  return { mismatch: null, compared }
}

function poisonUnplaced(model: DocumentModel) {
  for (const w of model.words) {
    w.targetX = Number.NaN
    w.targetY = Number.NaN
    if (!w.imageUrl) w.pixelWidth = Number.NaN
  }
}

test('every word the engine places matches a full layout of the same text, and no word is read before it is placed', () => {
  const docs = [
    { seed: 11, words: 1500 },
    { seed: 23, words: 4000 },
    { seed: 37, words: 800 },
    { seed: 59, words: 30000 },
  ]
  let compared = 0
  let checks = 0
  for (const doc of docs) {
    const markdown = bookMarkdown(doc.seed, doc.words)
    const model = bookModel(markdown)
    const oracle = bookModel(markdown)
    const loaded = new Map<string, { w: number; h: number }>()
    const r = seeded(doc.seed * 31)
    const int = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1))
    withCanvas(model, ({ engine, flushFrame, resize, setMaxWidth, click, move, paintErrors, images }) => {
      const frames = (n: number) => { for (let i = 0; i < n; i++) flushFrame() }
      const sentence = () => int(0, model.sentenceCount - 1)
      const terms = ['river', 'mill', 'quiet', 'iiii', 'stone', 'part']
      const actions: [string, () => void][] = [
        ['width', () => setMaxWidth(int(250, 1000))],
        ['font', () => engine.commit({ fontSizing: { kind: 'manual', size: int(12, 40) } })],
        ['jump', () => engine.setSentence(sentence(), { snap: r() < 0.5 })],
        ['glide', () => { engine.goToGlobal(sentence()); frames(int(1, 4)) }],
        ['next', () => { engine.nextSentence(); engine.nextSentence() }],
        ['prev', () => engine.prevSentence()],
        ['unfocus', () => engine.setSentence(null)],
        ['far glide then width', () => { engine.goToGlobal(sentence()); setMaxWidth(int(250, 1000)) }],
        ['map', () => { engine.setZoom(0); frames(int(5, 200)) }],
        ['half zoom', () => engine.setZoom(0.3 + r() * 0.5)],
        ['zoom in', () => engine.setZoom(1)],
        ['map click', () => { if (engine.getZoom() < 1) click(int(0, 1023), int(0, 599)) }],
        ['map hover', () => move(int(0, 1023), int(0, 599))],
        ['map column', () => engine.stepColumn(r() < 0.5 ? -1 : 1)],
        ['map scroll', () => engine.scrollMap(int(-200, 200))],
        ['swipe', () => engine.scrollBy(int(-300, 300), r() < 0.5)],
        ['search', () => engine.setSearch(terms[int(0, terms.length - 1)])],
        ['marks', () => engine.setMarks([sentence(), sentence(), sentence()])],
        ['gather', () => engine.setThread(engine.setSearch(terms[int(0, terms.length - 1)]).thread)],
        ['unfold', () => engine.setThread(null)],
        ['resize', () => resize(int(500, 1600), int(400, 1000))],
        ['wide', () => resize(int(1700, 2800), int(400, 1200))],
        ['side click', () => click(int(0, 2800), int(0, 1199))],
        ['font family', () => engine.commit({ fontFamily: r() < 0.5 ? 'Other' : '' })],
        ['image', () => {
          const image = images.find(img => img.naturalWidth === 0)
          if (!image) return
          const size = { w: int(1, 1400), h: int(1, 900) }
          loaded.set((image as unknown as { src: string }).src, size)
          image.load(size.w, size.h)
        }],
        ['paragraph rows', () => {
          const rows = engine.getParagraphRows(int(0, model.wordsByParagraph.length - 1))
          if (rows) expect(rows.maxRow).toBeGreaterThanOrEqual(rows.minRow)
        }],
      ]
      frames(3)
      for (let step = 0; step < 60; step++) {
        const [name, act] = actions[int(0, actions.length - 1)]
        engine.inspect().forget()
        poisonUnplaced(model)
        act()
        frames(r() < 0.2 ? 120 : int(1, 12))
        const where = `doc ${doc.seed} step ${step} ${name}`
        expect(`${where} ${paintErrors.join(' ')}`).toBe(`${where} `)
        const lost = model.words.findIndex(w => !Number.isFinite(w.animX) || !Number.isFinite(w.animY) || !Number.isFinite(w.focusDy))
        expect(`${where} ${lost}`).toBe(`${where} -1`)
        const result = oracleMismatch(engine.inspect(), oracle, loaded)
        expect(`${where} ${result.mismatch}`).toBe(`${where} null`)
        compared += result.compared
        checks++
      }
    })
  }
  expect(checks).toBe(docs.length * 60)
  expect(compared).toBeGreaterThan(20000)
})

test('a width change on a long text places only the paragraphs near the screen', () => {
  const model = bookModel(bookMarkdown(59, 30000))
  withCanvas(model, ({ engine, flushFrame, setMaxWidth }) => {
    engine.setSentence(Math.floor(model.sentenceCount / 2), { snap: true })
    for (let i = 0; i < 10; i++) flushFrame()
    const before = engine.inspect().placements
    setMaxWidth(540)
    for (let i = 0; i < 3; i++) flushFrame()
    const info = engine.inspect()
    expect(info.placed.length).toBeGreaterThan(0)
    expect(info.placements - before).toBeLessThan(info.blockCount * 0.05)
  })
})

test('on the map of a long text, marks far from the sentence being read are drawn and a click in a far column moves there', () => {
  const model = bookModel(bookMarkdown(59, 30000))
  withCanvas(model, ({ engine, flushFrame, click, paintErrors }) => {
    engine.setSentence(40, { snap: true })
    engine.setZoom(0)
    for (let i = 0; i < 200; i++) flushFrame()
    expect(engine.inMap()).toBe(true)
    const last = model.sentenceCount - 1
    engine.inspect().forget()
    poisonUnplaced(model)
    engine.setMarks([last - 3, Math.floor(last / 2)])
    flushFrame()
    expect(paintErrors).toEqual([])

    engine.inspect().forget()
    poisonUnplaced(model)
    click(1000, 300)
    expect(engine.getGlobalSentence()!).toBeGreaterThan(model.sentenceCount / 2)
  })
})

test('in a window with room only for slivers of side columns, reading, stepping, swiping, clicking and a slight zoom paint exactly what they did when slivers arrived', () => {
  withCanvas(chapters(30, 12), ({ engine, flushFrame, focusSentence, click, drawnText, screenBars }) => {
    const frames: string[] = []
    const record = () => {
      drawnText.length = 0
      screenBars.length = 0
      flushFrame()
      frames.push(JSON.stringify([drawnText, screenBars]))
    }
    focusSentence(200)
    record()
    for (let i = 0; i < 10; i++) {
      engine.nextSentence()
      record()
      record()
    }
    engine.scrollBy(90, true)
    record()
    for (let i = 0; i < 40; i++) flushFrame()
    record()
    click(300, 120)
    record()
    record()
    engine.setZoom(0.9)
    for (let i = 0; i < 6; i++) record()
    engine.setSearch('hill')
    engine.setMarks([210, 212])
    record()
    expect(frames.length).toBe(32)
    expect(Bun.hash(frames.join('\n')).toString(36)).toMatchSnapshot()
  })
})

const numbered = Array.from({ length: 300 }, (_, i) => `Line ${i} holds a sentence.`).join('\n')

function settledNumbers(drawnText: { text: string; x: number; y: number; alpha: number }[]) {
  return drawnText.flatMap((entry, i) => {
    const run = entry.text.match(/^Line (\d+) /)
    if (run) return [{ ...entry, line: Number(run[1]) }]
    return entry.text === 'Line ' && /^\d+ $/.test(drawnText[i + 1]?.text ?? '') ? [{ ...entry, line: Number(drawnText[i + 1].text) }] : []
  })
}

test('in a wide window the text above the screen continues dimmer in a column on the left and the text below in one on the right', () => {
  withCanvas(numbered, ({ flushFrame, focusSentence, resize, screenText: drawnText }) => {
    resize(2400, 600)
    focusSentence(150)
    for (let i = 0; i < 200; i++) flushFrame()
    drawnText.length = 0
    resize(2400, 600)
    for (let i = 0; i < 200; i++) flushFrame()
    drawnText.length = 0
    focusSentence(150)
    flushFrame()
    const pitch = 720 + 720 * 0.12
    const numbers = settledNumbers(drawnText)
    const middle = numbers.filter(entry => entry.x >= 840 && entry.x < 1560)
    const left = numbers.filter(entry => entry.x < 840 - 64)
    const right = numbers.filter(entry => entry.x > 1560 + 64)
    expect(middle.length).toBeGreaterThan(10)
    expect(left.length).toBeGreaterThan(10)
    expect(right.length).toBeGreaterThan(10)
    const anchor = middle.find(entry => entry.line === 150)!
    const step = middle.find(entry => entry.line === 151)!.y - anchor.y
    const expected = (line: number) => anchor.y + (line - 150) * step
    for (const entry of middle) expect(entry.y).toBeCloseTo(expected(entry.line), 6)
    for (const entry of left) {
      expect(entry.line).toBeLessThan(Math.min(...middle.filter(m => m.y >= 0).map(m => m.line)))
      expect(entry.x).toBeCloseTo(anchor.x - pitch, 6)
      expect(entry.y).toBeCloseTo(expected(entry.line) + 600, 6)
    }
    for (const entry of right) {
      expect(entry.line).toBeGreaterThan(Math.max(...middle.filter(m => m.y + step <= 600).map(m => m.line)))
      expect(entry.x).toBeCloseTo(anchor.x + pitch, 6)
      expect(entry.y).toBeCloseTo(expected(entry.line) - 600, 6)
    }
    expect(Math.max(...left.map(entry => entry.line)) + 1).toBeGreaterThanOrEqual(Math.min(...middle.map(m => m.line)))
    expect(Math.min(...right.map(entry => entry.line)) - 1).toBeLessThanOrEqual(Math.max(...middle.map(m => m.line)))
    for (const entry of [...left, ...right]) expect(entry.text).toBe(`Line ${entry.line} holds a sentence.`)
    const dimmest = Math.min(...middle.map(entry => entry.alpha))
    for (const entry of [...left, ...right]) {
      expect(entry.alpha).toBeGreaterThan(0)
      expect(entry.alpha).toBeLessThan(dimmest)
    }
  })
})

test('side columns show from their first pixel on screen, cropped by the window edge, at the same dimness at rest and at every zoom, and only wholly hidden ones are skipped', () => {
  withCanvas(numbered, ({ engine, flushFrame, focusSentence, resize, screenText }) => {
    const pitch = 720 + 720 * 0.12
    const alphas = new Set<number>()
    let cropped = 0
    const look = (width: number, k: number, drawn: Set<number>) => {
      screenText.length = 0
      engine.setFocusStyle('gray')
      flushFrame()
      const middle = Math.floor((width - 720) / 2)
      for (const entry of settledNumbers(screenText)) {
        const x = width / 2 + (entry.x - width / 2) / k
        const y = 300 + (entry.y - 300) / k
        const column = Math.round((x - middle) / pitch)
        if (column === 0 || y < -25 || y > 625) continue
        drawn.add(column)
        alphas.add(Math.round(entry.alpha * 1e9))
        const left = width / 2 + (middle + column * pitch - width / 2) * k
        if (left < 0 || left + 720 * k > width) cropped++
      }
      return middle
    }
    for (const [width, zoom] of [[1024, 1], [1300, 1], [1800, 1], [2400, 1], [1024, 0.9], [1300, 0.85], [2400, 0.8]]) {
      resize(width, 600)
      focusSentence(150)
      engine.setZoom(zoom)
      for (let i = 0; i < 300; i++) flushFrame()
      const drawn = new Set<number>()
      const middle = look(width, zoom, drawn)
      for (let column = -4; column <= 4; column++) {
        if (column === 0) continue
        const left = width / 2 + (middle + column * pitch - width / 2) * zoom
        expect(drawn.has(column)).toBe(left < width && left + 720 * zoom > 0)
      }
    }
    resize(1300, 600)
    engine.setZoom(1)
    for (let i = 0; i < 300; i++) flushFrame()
    engine.setZoom(0.82)
    for (let i = 0; i < 40; i++) look(1300, engine.getZoom(), new Set())
    expect([...alphas]).toEqual([Math.round(0.2 * 1e9)])
    expect(cropped).toBeGreaterThan(50)
  })
})

test('the sheet is fixed: while zooming out and back every numbered line is painted once, in one column, at one sheet position, at any window width', () => {
  withCanvas(numbered, ({ engine, flushFrame, focusSentence, resize, screenText, scales }) => {
    for (const width of [880, 1024, 1440]) {
      resize(width, 600)
      engine.setZoom(1)
      focusSentence(150)
      for (let i = 0; i < 300; i++) flushFrame()
      const sheet = new Map<number, [number, number]>()
      const columns = new Set<number>()
      let frames = 0
      const frame = (z: number) => {
        engine.setZoom(z)
        screenText.length = 0
        engine.setFocusStyle('gray')
        flushFrame()
        const k = scales.at(-1)!
        const numbers = settledNumbers(screenText)
        const lines = numbers.map(entry => entry.line)
        expect(new Set(lines).size).toBe(lines.length)
        for (const entry of numbers) {
          const x = width / 2 + (entry.x - width / 2) / k
          const y = 300 + (entry.y - 300) / k
          columns.add(Math.round(x / 864))
          const was = sheet.get(entry.line)
          if (!was) sheet.set(entry.line, [x, y])
          else {
            expect(x).toBeCloseTo(was[0], 4)
            expect(y).toBeCloseTo(was[1], 4)
          }
        }
        frames++
      }
      for (let z = 0.995; z > 0.8; z *= 0.995) frame(z)
      for (let z = 0.8; z < 1; z /= 0.995) frame(z)
      expect(frames).toBeGreaterThan(60)
      expect(columns.size).toBeGreaterThanOrEqual(3)
      expect(sheet.size).toBeGreaterThan(60)
    }
  })
})

const longNumbered = Array.from({ length: 3000 }, (_, i) => `Line ${i} holds a sentence.`).join('\n')
const longWrapped = Array.from({ length: 2000 }, (_, i) => `Line ${i} holds a sentence that runs on and on across the reading column until it wraps.`).join('\n')

test('zoomed out, real neighbouring text fills the window above, below and to the sides, earlier text above or left and later below or right, with no line twice and no readable words overlapping', () => {
  for (const [width, height] of [[1440, 900], [2400, 1200], [1024, 600]]) {
    withCanvas(longWrapped, ({ engine, flushFrame, focusSentence, resize, inked, screenText }) => {
      resize(width, height)
      focusSentence(1000)
      for (let i = 0; i < 200; i++) flushFrame()
      for (const asked of [0.5, 0.33]) {
        const zoom = Math.max(asked, engine.inspect().barsZoom)
        engine.setZoom(zoom)
        for (let i = 0; i < 300; i++) flushFrame()
        inked.length = 0
        screenText.length = 0
        engine.setFocusStyle('gray')
        flushFrame()
        expect(engine.inspect().mapMix).toBe(0)
        const cells = new Set<string>()
        for (const ink of inked) {
          if (ink.alpha <= 0.02) continue
          for (let cx = Math.max(0, Math.floor(ink.x / (width / 12))); cx <= Math.min(11, Math.floor((ink.x + ink.width) / (width / 12))); cx++)
            for (let cy = Math.max(0, Math.floor(ink.y / (height / 8))); cy <= Math.min(7, Math.floor((ink.y + ink.height) / (height / 8))); cy++) cells.add(`${cx},${cy}`)
        }
        const row = (cy: number) => Array.from({ length: 12 }, (_, cx) => cells.has(`${cx},${cy}`)).filter(Boolean).length
        expect(cells.size).toBeGreaterThanOrEqual(12 * 8 * 0.85)
        expect(row(0)).toBeGreaterThanOrEqual(9)
        expect(row(7)).toBeGreaterThanOrEqual(9)
        if (zoom > asked) continue

        const numbers = settledNumbers(screenText)
        const lines = numbers.filter(entry => entry.line !== 1000).map(entry => entry.line)
        expect(new Set(lines).size).toBe(lines.length)
        const sheetY = (y: number) => height / 2 + (y - height / 2) / zoom
        const middle = numbers.filter(entry => Math.abs(entry.x + 360 * zoom - width / 2) < 400 * zoom && sheetY(entry.y) > -40 && sheetY(entry.y) < height + 40)
        const lo = Math.min(...middle.map(entry => entry.line))
        const hi = Math.max(...middle.map(entry => entry.line))
        const above = numbers.filter(entry => sheetY(entry.y) < -40 && entry.line !== 1000)
        const below = numbers.filter(entry => sheetY(entry.y) > height + 40)
        expect(above.length).toBeGreaterThan(5)
        expect(below.length).toBeGreaterThan(5)
        for (const entry of above) expect(entry.line).toBeLessThan(lo)
        for (const entry of below) expect(entry.line).toBeGreaterThan(hi)
        if (asked === 0.5) {
          const words = inked.filter(ink => ink.text !== null && ink.alpha > 0.02 && ink.height > 4 && !(ink.k === 1 && ink.height === 15)).sort((a, b) => a.y - b.y)
          for (let i = 0; i < words.length; i++)
            for (let j = i + 1; j < words.length && words[j].y < words[i].y + words[i].height - 0.5; j++)
              expect(words[i].x < words[j].x + words[j].width - 0.5 && words[j].x < words[i].x + words[i].width - 0.5).toBe(false)
        }
      }
    })
  }
})

test('rows above and below come in dim from their first pixel and darken gradually as the zoom pulls out, and zooming back paints exactly what the way out painted', () => {
  withCanvas(longNumbered, ({ engine, flushFrame, focusSentence, resize, screenText, screenBars }) => {
    resize(1440, 900)
    focusSentence(1500)
    for (let i = 0; i < 200; i++) flushFrame()
    const out = new Map<string, string>()
    const alphaOf = new Map<number, number>()
    let firstSeen = 0
    let paints = 0
    const frame = (z: number, back: boolean) => {
      engine.setZoom(z)
      for (let i = 0; i < 100; i++) flushFrame()
      screenText.length = 0
      screenBars.length = 0
      engine.setFocusStyle('gray')
      flushFrame()
      const key = z.toFixed(6)
      const painted = JSON.stringify([screenText.map(e => [e.text, e.x.toFixed(4), e.y.toFixed(4), e.alpha.toFixed(6)]), screenBars.map(b => [b.x.toFixed(4), b.y.toFixed(4), b.width.toFixed(4), b.alpha.toFixed(6)])])
      if (!back) out.set(key, painted)
      else if (out.has(key)) {
        expect(painted).toBe(out.get(key)!)
        paints++
      }
      if (back) return
      const opening = alphaOf.size === 0
      for (const entry of settledNumbers(screenText)) {
        if (450 + (entry.y - 450) / z > -40) continue
        const was = alphaOf.get(entry.line)
        expect(entry.alpha).toBeGreaterThan(0.05)
        if (opening) expect(entry.alpha).toBeLessThan(0.1)
        if (was === undefined) {
          firstSeen++
        } else {
          expect(entry.alpha).toBeGreaterThanOrEqual(was - 1e-9)
          expect(entry.alpha - was).toBeLessThan(0.02)
        }
        alphaOf.set(entry.line, entry.alpha)
      }
    }
    const zooms: number[] = []
    for (let z = 1; z > 0.45; z *= 0.98) zooms.push(z)
    for (const z of zooms) frame(z, false)
    for (const z of [...zooms].reverse()) frame(z, true)
    expect(firstSeen).toBeGreaterThan(20)
    expect(paints).toBe(zooms.length)
    expect(Math.max(...alphaOf.values())).toBeGreaterThan(0.15)
  })
})

test('a click on any line painted above, below or beside the middle reads that line, and zooming back in brings it to the middle', () => {
  withCanvas(longNumbered, ({ engine, flushFrame, focusSentence, resize, click, screenText }) => {
    resize(1440, 900)
    let clicks = 0
    for (const [zoom, pick] of [[0.5, 0], [0.5, 1], [0.5, 2], [0.5, 3], [0.33, 0], [0.33, 3], [0.7, 0], [0.7, 1]] as const) {
      engine.setZoom(1)
      focusSentence(1500)
      for (let i = 0; i < 200; i++) flushFrame()
      engine.setZoom(zoom)
      for (let i = 0; i < 300; i++) flushFrame()
      screenText.length = 0
      engine.setFocusStyle('gray')
      flushFrame()
      const sheetY = (y: number) => 450 + (y - 450) / zoom
      const numbers = settledNumbers(screenText).filter(entry => entry.x > 10 && entry.x < 1300 && entry.y > 10 && entry.y < 880)
      const choices = [
        numbers.find(entry => sheetY(entry.y) < -40),
        numbers.findLast(entry => sheetY(entry.y) > 940),
        numbers.find(entry => sheetY(entry.y) < -40 && entry.x > 900),
        numbers.findLast(entry => sheetY(entry.y) > 940 && entry.x < 400),
      ]
      const target = choices[pick] ?? choices[0]
      if (!target) continue
      click(target.x + 4, target.y + 3 * zoom)
      expect(engine.getGlobalSentence()).toBe(target.line)
      clicks++
      engine.setZoom(1)
      for (let i = 0; i < 300; i++) flushFrame()
      screenText.length = 0
      engine.setFocusStyle('highlight')
      flushFrame()
      const settled = settledNumbers(screenText).find(entry => entry.line === target.line && entry.alpha === 1)!
      expect(settled.x).toBeGreaterThanOrEqual(360)
      expect(settled.x).toBeLessThan(1080)
      expect(Math.abs(settled.y - 450)).toBeLessThan(30)
    }
    expect(clicks).toBe(8)
  })
})

test('the zoomed-out sheet of a very large text paints each frame quickly', () => {
  withCanvas(chapters(240, 40), ({ engine, flushFrame, focusSentence, resize }) => {
    resize(1440, 900)
    focusSentence(20000)
    for (let i = 0; i < 100; i++) flushFrame()
    const { minZoom } = engine.inspect()
    let frames = 0
    let worst = 0
    for (let z = 1; z > minZoom; z *= 0.96) {
      engine.setZoom(z)
      const started = Bun.nanoseconds()
      flushFrame()
      worst = Math.max(worst, (Bun.nanoseconds() - started) / 1e6)
      frames++
    }
    expect(frames).toBeGreaterThan(30)
    expect(worst).toBeLessThan(250)
  })
})

test('a click on a cropped side column reads the sentence painted under it, and a click above or below a strip or the middle column lands only on text painted in that column', () => {
  const long = Array.from({ length: 300 }, (_, i) => `${Array(24).fill(`w${i}`).join(' ')}.`).join('\n')
  withCanvas(long, ({ engine, flushFrame, focusSentence, resize, click, inked }) => {
    const paint = () => {
      inked.length = 0
      engine.setFocusStyle('gray')
      flushFrame()
      return inked.filter(ink => ink.text !== null && /^w\d+/.test(ink.text) && ink.alpha > 0.01)
    }
    resize(1024, 600)
    focusSentence(150)
    for (let i = 0; i < 300; i++) flushFrame()
    const under = paint().find(ink => ink.alpha < 0.5 && ink.x <= 30 && 30 <= ink.x + ink.width && ink.y > 200 && ink.y < 400)!
    expect(under.x).toBeLessThan(0)
    click(30, under.y + under.height / 2)
    expect(engine.getGlobalSentence()).toBe(Number(under.text!.match(/^w(\d+)/)![1]))

    resize(1440, 900)
    focusSentence(150)
    engine.setZoom(0.7)
    for (let i = 0; i < 300; i++) flushFrame()
    const pitch = 720 + 720 * 0.12
    const shownIn = (column: number) => {
      const left = 720 + (360 + column * pitch - 720) * 0.7
      return { x: left + 300 * 0.7, lines: new Set(paint().filter(ink => ink.x >= left - 1 && ink.x < left + 720 * 0.7).map(ink => Number(ink.text!.match(/^w(\d+)/)![1]))) }
    }
    for (const [column, y] of [[1, 40], [-1, 870], [0, 20], [0, 885]]) {
      focusSentence(150)
      for (let i = 0; i < 300; i++) flushFrame()
      const { x, lines } = shownIn(column)
      expect(lines.size).toBeGreaterThan(5)
      click(x, y)
      expect(lines.has(engine.getGlobalSentence()!)).toBe(true)
    }
  })
})

test('the sentence being read is painted in exactly the same place whether or not side columns are showing', () => {
  const focusAt = (width: number) => {
    let painted: string[] = []
    withCanvas(chapters(30, 12), ({ engine, flushFrame, focusSentence, resize, drawnText }) => {
      resize(width, 600)
      focusSentence(200)
      for (let i = 0; i < 200; i++) flushFrame()
      engine.nextSentence()
      for (let i = 0; i < 200; i++) flushFrame()
      drawnText.length = 0
      engine.setFocusStyle('gray')
      flushFrame()
      painted = drawnText.filter(entry => entry.alpha === 1).map(entry => `${entry.text}@${entry.x - width / 2},${entry.y}`)
    })
    return painted
  }
  const narrow = focusAt(1024)
  expect(narrow.length).toBeGreaterThan(5)
  expect(focusAt(2400)).toEqual(narrow)
})

test('a click on a sentence in a side column reads it next and slides it into the middle', () => {
  withCanvas(numbered, ({ engine, flushFrame, focusSentence, resize, click, screenText: drawnText }) => {
    const origins: number[] = []
    engine.onJump = (from) => origins.push(from)
    resize(2400, 600)
    focusSentence(150)
    for (let i = 0; i < 200; i++) flushFrame()
    drawnText.length = 0
    engine.setFocusStyle('gray')
    flushFrame()
    const target = settledNumbers(drawnText).find(entry => entry.x > 1600 && entry.y > 200 && entry.y < 400)!
    click(target.x + 2, target.y + 4)
    expect(engine.getGlobalSentence()).toBe(target.line)
    expect(origins).toEqual([150])
    for (let i = 0; i < 300; i++) flushFrame()
    drawnText.length = 0
    engine.setFocusStyle('highlight')
    flushFrame()
    const settled = settledNumbers(drawnText).find(entry => entry.line === target.line && entry.alpha === 1)!
    expect(settled.x).toBeGreaterThanOrEqual(840)
    expect(settled.x).toBeLessThan(1560)
    expect(Math.abs(settled.y - 300)).toBeLessThan(30)
  })
})

test('a click on a link in a side column opens it, and a click beside it reads that sentence', () => {
  const url = 'https://example.com/side'
  const linked = Array.from({ length: 300 }, (_, i) => i === 220 ? `Line ${i} holds a [[link:${url}]]portal[[/link]] here.` : `Line ${i} holds a sentence.`).join('\n')
  withCanvas(linked, ({ engine, flushFrame, focusSentence, resize, click, screenText, openedUrls }) => {
    resize(2400, 600)
    focusSentence(200)
    for (let i = 0; i < 300; i++) flushFrame()
    screenText.length = 0
    engine.setFocusStyle('gray')
    flushFrame()
    const link = screenText.find(entry => entry.text.startsWith('portal'))!
    expect(link.x).toBeGreaterThan(1560 + 64)
    click(link.x + 2, link.y + 4)
    expect(openedUrls).toEqual([url])
    expect(engine.getGlobalSentence()).toBe(200)
    click(link.x - 40, link.y + 4)
    expect(openedUrls).toEqual([url])
    expect(engine.getGlobalSentence()).toBe(220)
  })
})

test('an image that finishes loading leaves the lines of the paragraph being read as they were', () => {
  const paragraph = ['Rain', 'Wind', 'Snow', 'Fog', 'Hail', 'Sun', 'Frost', 'Mist', 'Dew', 'Ice', 'Heat', 'Cloud', 'Gale', 'Haze', 'Sleet', 'Smog'].map((name, i) => `${name} came a ${'x'.repeat(3 + (i * 7) % 11)} way over the ${'y'.repeat(2 + (i * 5) % 13)} hill and stayed.`).join(' ')
  withCanvas(`${paragraph}\n\n[[image:https://example.com/image.png]]Example[[/image]]\n\n${paragraph}`, ({ flushFrame, focusSentence, images, drawnText }) => {
    focusSentence(13)
    for (let i = 0; i < 200; i++) flushFrame()
    const lines = () => {
      drawnText.length = 0
      focusSentence(13)
      flushFrame()
      return drawnText.slice(0, 60).map(entry => `${entry.text}@${entry.x},${entry.y}`)
    }
    const before = lines()
    images[0].load(300, 100)
    for (let i = 0; i < 200; i++) flushFrame()
    expect(lines()).toEqual(before)
  })
})

test('jumps inside a gathered thread report where they leave from and land as sentences of the whole text', () => {
  withCanvas(numbered, ({ engine, flushFrame, focusSentence, click, screenText }) => {
    const jumps: [number, number][] = []
    engine.onJump = (from, to) => jumps.push([from, to])
    focusSentence(7)
    engine.setThread([40, 90, 140, 190])
    expect(jumps).toEqual([[7, 40]])
    for (let i = 0; i < 200; i++) flushFrame()
    screenText.length = 0
    engine.setFocusStyle('gray')
    flushFrame()
    const target = settledNumbers(screenText).find(entry => entry.line === 140)!
    click(target.x + 2, target.y + 4)
    expect(engine.getGlobalSentence()).toBe(140)
    expect(jumps).toEqual([[7, 40], [40, 140]])
  })
})

test('gathering a near match holds every sentence of each place, and the marks cover both words', () => {
  const source = 'A fox slept. The hen was red. Nothing here. A red fox ran. Quiet. Nothing else. A fox. Then more. Red sky.'
  withCanvas(source, ({ engine, flushFrame, bars }) => {
    const found = engine.setSearch('fox red')
    expect([found.mode, found.sentences]).toEqual(['near', [0, 3]])
    engine.setThread(found.thread)
    const visited = [engine.getGlobalSentence()]
    for (let i = 0; i < 3; i++) {
      engine.nextSentence()
      visited.push(engine.getGlobalSentence())
    }
    expect(visited).toEqual([0, 1, 3, 3])
    bars.length = 0
    flushFrame()
    expect(bars.length).toBeGreaterThanOrEqual(4)
  })
})

test('a click moves the focus at once, and a double-click goes there once and hands over the word', () => {
  const source = Array.from({ length: 30 }, (_, index) => `Line ${index} holds a sentence.`).join('\n')
  withCanvas(source, ({ engine, flushFrame, click, doubleClick, pendingTimers, drawnText }) => {
    const picked: string[] = []
    const jumps: number[] = []
    engine.onWordPick = (text) => picked.push(text)
    engine.onJump = (from) => jumps.push(from)
    flushFrame()
    const target = drawnText.filter(entry => entry.text === 'holds ')[4]
    const own = drawnText.filter(entry => entry.text === 'holds ')[0]

    click(target.x + 2, target.y + 4)
    expect(engine.getGlobalSentence()).toBe(4)
    expect(pendingTimers()).toBe(0)
    engine.setSentence(0, { snap: true })
    jumps.length = 0

    doubleClick(target.x + 2, target.y + 4)
    expect(engine.getGlobalSentence()).toBe(4)
    expect(picked).toEqual(['holds '])
    expect(jumps).toEqual([0])

    engine.setSentence(0, { snap: true })
    for (let i = 0; i < 100; i++) flushFrame()
    const focused: Array<number | null> = []
    engine.onStateChange = (_style, sentence) => focused.push(sentence)
    doubleClick(own.x + 2, own.y + 4)
    expect(engine.getGlobalSentence()).toBe(0)
    expect(focused).toEqual([])
    expect(picked).toEqual(['holds ', 'holds '])
    expect(jumps).toEqual([0])
  })
})

test('a double-click searches the word first clicked even when the text slid under the pointer between the clicks', () => {
  const source = Array.from({ length: 40 }, (_, index) => `Word${index} holds a sentence.`).join('\n')
  withCanvas(source, ({ engine, flushFrame, doubleClick, drawnText }) => {
    const picked: string[] = []
    engine.onWordPick = (text) => picked.push(text)
    flushFrame()
    const far = drawnText.find(entry => entry.text === 'Word9 ')!
    doubleClick(far.x + 2, far.y + 4, () => { for (let i = 0; i < 40; i++) flushFrame() })
    expect(picked).toEqual(['Word9 '])
    expect(engine.getGlobalSentence()).toBe(9)
  })
})

test('a double-click on a link opens it once', () => {
  const url = 'https://example.com/once'
  withCanvas(`Start here. A [[link:${url}]]portal[[/link]] waits.`, ({ engine, flushFrame, doubleClick, drawnText, openedUrls }) => {
    const picked: string[] = []
    engine.onWordPick = (text) => picked.push(text)
    flushFrame()
    const link = drawnText.find(entry => entry.text.startsWith('portal'))!
    doubleClick(link.x + 2, link.y + 4)
    expect(openedUrls).toEqual([url])
    expect(picked).toEqual(['portal '])
    expect(engine.getGlobalSentence()).toBe(0)
  })
})

test('widening a gathered thread keeps the sentence being read exactly where it is, draws the context fainter, and steps by sentence through it', () => {
  const filler = (from: number) => Array.from({ length: 30 }, (_, i) => `Plain sentence ${from + i} says little here.`).join(' ')
  const source = `${filler(0)} Before the swimmer came a long sentence that wraps across a line or two of text. The otter swam past the old mill and on under the bridge. After it the river was quiet again for a while. ${filler(100)} One more otter here. ${filler(200)}`
  withCanvas(source, ({ engine, flushFrame, drawnText }) => {
    const core = engine.setSearch('otter').thread
    const focus = core[0]
    engine.setSentence(focus, { snap: true })
    const settle = () => { for (let i = 0; i < 120; i++) flushFrame() }
    const shown = (r: number) => r === 0 ? core : Array.from(new Set(core.flatMap(s => Array.from({ length: 2 * r + 1 }, (_, k) => s - r + k)))).sort((a, b) => a - b)
    const place = () => {
      drawnText.length = 0
      engine.setFocusStyle('gray')
      flushFrame()
      return drawnText.filter(entry => ['swam ', 'bridge.', 'mill '].includes(entry.text)).map(entry => `${entry.text}${entry.x.toFixed(0)},${entry.y.toFixed(0)}`).join(' ')
    }
    engine.setThread(shown(1), core)
    settle()
    const one = place()
    expect(one.split(' ').length).toBeGreaterThanOrEqual(3)
    const alphaOf = (word: string) => drawnText.filter(entry => entry.text === word).at(-1)!.alpha
    expect(alphaOf('quiet ')).toBeLessThan(alphaOf('more '))
    for (const r of [0, 2, 1, 3, 0, 1]) {
      engine.setThread(shown(r), core)
      expect(engine.getGlobalSentence()).toBe(focus)
      settle()
      expect(place()).toBe(one)
    }
    expect(engine.nextSentence()).toBe('ok')
    expect(engine.getGlobalSentence()).toBe(focus + 1)
  })
})

test('sorting a gather lines every match up in one column with the match being read held in place, steps row by row and block by block, and a click reads that match in book order', () => {
  const filler = (from: number) => Array.from({ length: 12 }, (_, i) => `Plain sentence ${from + i} says little here.`).join(' ')
  const lines = ['A grey otter swam fast.', 'The old otter slept.', 'One young otter swam home.', 'Here in the cold river an otter ate fish.', 'Then the otter swam off.']
  const source = lines.map((line, i) => `${filler(i * 100)}\n\n${line}`).join('\n\n') + `\n\n${filler(900)}`
  withCanvas(source, ({ engine, flushFrame, drawnText, click }) => {
    const model = engine.getModel()
    const found = engine.setSearch('otter')
    expect(found.anchors).toHaveLength(5)
    engine.setThread(found.thread)
    const focus = found.sentences[3]
    engine.goToGlobal(focus)
    const settle = (frames = 150) => { for (let i = 0; i < frames; i++) flushFrame() }
    settle()
    const otters = () => {
      drawnText.length = 0
      engine.setFocusStyle('gray')
      flushFrame()
      return drawnText.filter(entry => entry.text === 'otter ')
    }
    const word = (text: string) => drawnText.filter(entry => entry.text === text)
    otters()
    const held = word('ate ')
    expect(held).toHaveLength(1)

    let picked = 0
    engine.onRowPick = () => { picked++ }
    engine.setConcordance(concordance(model, found.anchors, found.span, 'next'))
    expect(engine.sorted()).toBe(true)
    expect(engine.getGlobalSentence()).toBe(focus)
    otters()
    const first = word('ate ')
    expect(first).toHaveLength(1)
    expect(first[0].alpha).toBe(1)
    expect(first[0].x).toBeCloseTo(held[0].x, 3)
    expect(first[0].y).toBeCloseTo(held[0].y, 3)

    settle()
    const rows = otters()
    expect(rows).toHaveLength(5)
    expect(new Set(rows.map(entry => Math.round(entry.x))).size).toBe(1)
    const ys = rows.map(entry => entry.y).sort((a, b) => a - b)
    for (let i = 1; i < ys.length; i++) expect(ys[i] - ys[i - 1]).toBeCloseTo(ys[1] - ys[0], 3)
    const after = drawnText.filter(entry => ['ate ', 'slept.', 'swam '].includes(entry.text)).sort((a, b) => a.y - b.y).map(entry => entry.text)
    expect(after).toEqual(['ate ', 'slept.', 'swam ', 'swam ', 'swam '])
    expect(drawnText.some(entry => entry.text === '3')).toBe(true)

    engine.setZoom(0.2)
    expect(engine.getZoom()).toBe(1)

    expect(engine.getGlobalSentence()).toBe(focus)
    expect(engine.nextSentence()).toBe('ok')
    expect(engine.getGlobalSentence()).toBe(found.sentences[1])
    expect(engine.stepBlock(1)).toBe(true)
    expect(engine.getGlobalSentence()).toBe(found.sentences[0])
    expect(engine.stepBlock(1)).toBe(true)
    expect(engine.getGlobalSentence()).toBe(found.sentences[0])
    engine.prevSentence()
    expect(engine.stepBlock(-1)).toBe(true)
    expect(engine.getGlobalSentence()).toBe(found.sentences[3])
    settle()

    const target = otters().sort((a, b) => a.y - b.y)[4]
    click(target.x + 4, target.y + 4)
    expect(picked).toBe(1)
    expect(engine.getGlobalSentence()).toBe(found.sentences[4])
    otters()
    const before = word('off.')[0]
    engine.setConcordance(null)
    expect(engine.sorted()).toBe(false)
    expect(engine.getGlobalSentence()).toBe(found.sentences[4])
    otters()
    const landed = word('off.')
    expect(landed).toHaveLength(1)
    expect(Math.abs(landed[0].y - before.y)).toBeLessThan(18)
    settle()
    otters()
    const final = word('off.')[0]
    expect(Math.abs(landed[0].x - before.x)).toBeLessThan(Math.abs(final.x - before.x) * 0.5 + 1e-6)
    drawnText.length = 0
    engine.setFocusStyle('gray')
    flushFrame()
    const words = new Set(drawnText.map(entry => entry.text.trim()))
    expect(words.has('Plain')).toBe(false)
    expect(drawnText.filter(entry => entry.text === 'off.' && entry.alpha === 1)).toHaveLength(1)
  })
})
