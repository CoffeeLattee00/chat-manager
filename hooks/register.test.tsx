import { expect, test } from 'claude-code/testing'
import type { On } from 'claude-code'

// The side pane on the right.
const PANE = {
  plugin: 'chat-manager',
  component: 'Pane',
  requestId: 'chat-manager',
  props: {
    title: 'Chat Manager',
    isFocused: false,
    bodyColumns: 77,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 36 },
    view: {},
  },
} as const

const REPLY = '# Kaynakça formatı\n\nAPA 7 kullan: Yazar, A. (Yıl). Başlık.'

// An in-memory store with versions, and the session's basics, standing for
// the engine's. `panes` lists the panes open, `opened` each open's placement.
function engine(on: On, oldFiles: Record<string, string> = {}, seed: Record<string, unknown> = {}) {
  const panes: string[] = []
  const opened: string[] = []
  const mem = new Map<string, { value: unknown; version: number }>(
    Object.entries(seed).map(([key, value]) => [key, { value, version: 1 }]),
  )
  on('store.get', (_, e) => {
    const held = mem.get(e.key) ?? { value: undefined, version: 0 }

    return e.isVersioned ? { value: held.value, version: held.version } : { value: held.value }
  })
  on('store.set', (_, e) => {
    const held = mem.get(e.key) ?? { value: undefined, version: 0 }
    if (e.ifVersion !== undefined && e.ifVersion !== held.version) {
      return { value: { isSet: false, version: held.version } }
    }
    mem.set(e.key, { value: e.value, version: held.version + 1 })

    return { value: { isSet: true, version: held.version + 1 } }
  })
  on('store.keys', () => ({ value: [...mem.keys()] }))
  on('fs.exists', () => ({ value: Object.keys(oldFiles).length > 0 }))
  on('fs.list', () => ({
    value: Object.keys(oldFiles).map(name => ({
      name,
      kind: 'file' as const,
      size: 1,
      mtimeMs: 0,
      isLink: false,
    })),
  }))
  on('fs.read', (_, e) => {
    const name = Object.keys(oldFiles).find(one => e.path.endsWith(one))

    return { value: name === undefined ? '' : (oldFiles[name] ?? '') }
  })
  on('ui.panes', () => ({
    value: panes.map(id => ({ id, title: id, isShown: true, isFocused: false, isPlaced: true })),
  }))
  on('ui.open', (_, e) => {
    opened.push(`${e.id}:${e.placement}`)
    if (!panes.includes(e.id)) {
      panes.push(e.id)
    }

    return { value: { isPlaced: true } }
  })
  on('ui.close', (_, e) => {
    panes.splice(panes.indexOf(e.id), 1)

    return { value: undefined }
  })
  on('clock.now', () => ({ value: 1765700000000 }))
  on('session.id', () => ({ value: 'sess-1' }))
  on('session.root', () => ({ value: 'C:\\Users\\x\\Final' }))
  on('ui.toast', () => ({ value: undefined }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  return { panes, opened }
}

const run = (command: string) => ({ command, args: '' }) as never

test('bookmark, search, folder and star in the side pane', async ($, on) => {
  const { panes } = engine(on)
  on('session.messages', () => ({
    value: [
      { role: 'user', text: 'kaynakça?', toolUses: [], uuid: 'u1' },
      { role: 'assistant', text: REPLY, toolUses: [], uuid: 'a1' },
    ],
  }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ran = await $.command.run(run('yerimi'))
  expect(ran.text).toBe('Yer imi eklendi: Kaynakça formatı')
  // Bookmarking does not open the pane by itself.
  expect(panes).toEqual([])
  // The same answer again is not added twice.
  expect((await $.command.run(run('yerimi'))).text).toBe(
    'Bu cevap zaten yer imlerinde: Kaynakça formatı',
  )

  expect((await $.command.run(run('chat-manager'))).text).toBe('Chat Manager açıldı.')

  for (const surface of ['desktop', 'terminal'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /Kaynakça formatı/ }))?.text).toBe('Kaynakça formatı')
    await ui.unmount()
  }

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  // Search that misses, then clears.
  await ui.input({ key: 'search', text: 'zzz', kind: 'change' })
  expect((await ui.find({ type: 'Text', text: /eşleşen/ }))?.text).toBe('Aramayla eşleşen yer imi yok.')
  await ui.input({ key: 'search', text: 'apa', kind: 'change' })
  expect(await ui.find({ type: 'Text', text: /Kaynakça formatı/ })).toBeDefined()

  // New folder, becomes the active filter, empty.
  await ui.press({ key: 'add-folder' })
  await ui.input({ key: 'new-folder', text: 'Final' })
  expect((await ui.find({ type: 'Text', text: /içinde yer imi yok/ }))?.text).toBe('Final içinde yer imi yok.')

  // Back to all, move the bookmark into the folder.
  await ui.press({ key: 'chip:all' })
  const titleButton = await ui.find({ type: 'Button', text: /Kaynakça formatı/ })
  const id = String(titleButton?.key).replace('open:', '')
  // The desktop app cannot scroll its transcript for a mod: no Git there.
  expect(await ui.find({ type: 'Button', key: `go:${id}` })).toBeUndefined()
  expect(await ui.findAll({ type: 'Button', text: /^Kaynakça formatı$/ })).toHaveLength(1)

  // A click on the preview shows the whole answer; Daralt folds it back.
  expect(await ui.find({ type: 'Markdown', key: `md:${id}` })).toBeUndefined()
  await ui.press({ key: `more:${id}` })
  expect(await ui.find({ type: 'Markdown', key: `md:${id}` })).toBeDefined()
  await ui.press({ key: `less:${id}` })
  expect(await ui.find({ type: 'Markdown', key: `md:${id}` })).toBeUndefined()
  await ui.press({ key: `open:${id}` })
  expect(await ui.find({ type: 'Markdown', key: `md:${id}` })).toBeDefined()
  await ui.press({ key: `open:${id}` })
  await ui.press({ key: `mv:${id}` })
  await ui.select({ key: `move:${id}`, value: 'Final' })
  await ui.press({ key: 'chip:Final' })
  expect(await ui.find({ type: 'Text', text: /Kaynakça formatı/ })).toBeDefined()

  // Star it; it shows under the starred chip.
  await ui.press({ key: `star:${id}` })
  await ui.press({ key: 'chip:★' })
  expect(await ui.find({ type: 'Text', text: /Kaynakça formatı/ })).toBeDefined()

  // Note.
  await ui.press({ key: `notebtn:${id}` })
  await ui.input({ key: `note:${id}`, text: 'Ödevin son sayfası için' })
  expect((await ui.find({ type: 'Text', text: /✎/ }))?.text).toBe('✎ Ödevin son sayfası için')

  // Delete with confirmation.
  await ui.press({ key: `del:${id}` })
  await ui.press({ key: `confirm-del:${id}` })
  expect(await ui.find({ type: 'Text', text: /Kaynakça formatı/ })).toBeUndefined()

  // ✕ closes the pane.
  await ui.press({ key: 'close' })
  expect(panes).toEqual([])
  await ui.unmount()
})

test('bookmarks of the old yer-imi mod are imported once', async ($, on) => {
  const old = {
    bookmarks: [
      {
        id: 'old-1',
        title: 'Eski yer imi',
        text: 'eski metin',
        sessionId: 's0',
        project: 'Final',
        requestId: null,
        createdAt: 1765600000000,
      },
    ],
    folders: ['Ödev'],
  }
  // The local install's store, before the switch to GitHub.
  const local = {
    bookmarks: [{ ...old.bookmarks[0], id: 'local-1', title: 'Yerel yer imi', text: 'yerel metin' }],
    folders: ['Final'],
  }
  engine(on, {
    'yer-imi_inline-47a42dce499e.json': JSON.stringify(old),
    'chat-manager_yerel-modlar-65ef945b1ee1.json': JSON.stringify(local),
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /Eski yer imi/ })).toBeDefined()
  expect(await ui.find({ type: 'Button', key: 'chip:Ödev' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Yerel yer imi/ })).toBeDefined()
  expect(await ui.find({ type: 'Button', key: 'chip:Final' })).toBeDefined()
  await ui.unmount()
})

test('copies of one answer are merged once at start', async ($, on) => {
  const one = (id: string, createdAt: number, extra: object = {}) => ({
    id,
    title: 'Aynı cevap',
    text: 'aynı  metin',
    note: '',
    folder: null,
    isStarred: false,
    sessionId: 's0',
    project: 'Final',
    requestId: null,
    createdAt,
    ...extra,
  })
  engine(on, {}, {
    bookmarks: [
      one('a', 1),
      one('b', 2, { isStarred: true, text: 'aynı metin' }),
      one('c', 3, { note: 'not' }),
      { ...one('d', 4), title: 'Başka', text: 'başka metin' },
    ],
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.findAll({ type: 'Button', text: /^Aynı cevap$/ })).toHaveLength(1)
  expect(await ui.find({ type: 'Button', key: 'star:a' })).toBeDefined()
  expect(await ui.find({ type: 'Button', text: /Yıldızlı 1/ })).toBeDefined()
  expect((await ui.find({ type: 'Text', text: /✎/ }))?.text).toBe('✎ not')
  expect(await ui.find({ type: 'Button', text: /^Başka$/ })).toBeDefined()
  await ui.unmount()
})

test('/chat-manager opens and closes the side pane', async ($, on) => {
  const { panes, opened } = engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  expect((await $.command.run(run('chat-manager'))).text).toBe('Chat Manager açıldı.')
  expect(panes).toEqual(['chat-manager'])
  // The app's usual seat: no full screen, no widget.
  expect(opened).toEqual(['chat-manager:undefined'])
  expect((await $.command.run(run('chat-manager'))).text).toBe('Chat Manager kapandı.')
  expect(panes).toEqual([])
})

test('the button opens and closes the side pane, wherever it sits', async ($, on) => {
  const { panes } = engine(on)

  // maxColumns 0: no gutter at all; 3: a narrow gutter (the left sidebar
  // open); 30: a roomy one.
  for (const [surface, maxColumns] of [
    ['desktop', 0],
    ['desktop', 3],
    ['desktop', 30],
    ['terminal', 0],
  ] as const) {
    const button = await $.ui.mount({
      plugin: 'chat-manager',
      component: 'BesidePrompt',
      requestId: 'beside',
      surface,
      props: { maxColumns, floatRows: 4, floatColumns: 40, isWorking: false, view: {} },
    })
    expect(await button.find({ type: 'Text', text: /☰/, in: 'opener' })).toBeDefined()

    // First press opens, second closes; a right click does nothing.
    await button.pointer({ type: 'enter', x: 1, y: 0 })
    await button.pointer({ type: 'down', x: 1, y: 0, button: 'left' })
    expect(panes).toEqual(['chat-manager'])
    await button.pointer({ type: 'down', x: 1, y: 0, button: 'left' })
    expect(panes).toEqual([])
    await button.pointer({ type: 'down', x: 1, y: 0, button: 'right' })
    expect(panes).toEqual([])

    await button.unmount()
  }
})
