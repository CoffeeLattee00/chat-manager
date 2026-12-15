import { expect, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import {
  addLink,
  applyPlan,
  asNodes,
  dedupe,
  moveNode,
  relationsOf,
  removeNode,
  rowsOfTranscript,
  shiftNode,
  tocOf,
  utf8Length,
} from './graph'
import type { Node } from '../types'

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

// Where the transcript of session sess-1 in C:\\Users\\x\\Final is kept, under the home folder.
const TRANSCRIPT = '\\.claude\\projects\\C--Users-x-Final\\sess-1.jsonl'

const CHAT = [
  { role: 'user', text: 'Kaynakça nasıl yazılır?', toolUses: [], uuid: 'u1' },
  { role: 'assistant', text: '# Kaynakça formatı\n\nAPA 7 kullan: Yazar, A. (Yıl). Başlık.', toolUses: [], uuid: 'a1' },
  { role: 'user', text: 'Peki dipnotlar?', toolUses: [], uuid: 'u2' },
  { role: 'assistant', text: 'Dipnotlar sayfa altında, numaralı yazılır.', toolUses: [], uuid: 'a2' },
] as const

// An in-memory store with versions, and the session's basics, standing for
// the engine's. `panes` lists the panes open, `prompt` what went to the box.
function engine(
  on: On,
  opts: { oldFiles?: Record<string, string>; seed?: Record<string, unknown>; plan?: unknown; draft?: string; transcript?: string } = {},
) {
  const oldFiles = opts.oldFiles ?? {}
  const panes: string[] = []
  const prompt: { text: string; mode: string }[] = []
  const toasts: string[] = []
  const mem = new Map<string, { value: unknown; version: number }>(
    Object.entries(opts.seed ?? {}).map(([key, value]) => [key, { value, version: 1 }]),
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
  on('store.delete', (_, e) => {
    const held = mem.get(e.key)
    mem.delete(e.key)

    return { value: { isDeleted: held !== undefined, version: (held?.version ?? 0) + 1 } }
  })
  on('store.keys', () => ({ value: [...mem.keys()] }))
  on('fs.exists', (_, e) => ({
    value: e.path.endsWith(TRANSCRIPT) ? opts.transcript !== undefined : Object.keys(oldFiles).length > 0,
  }))
  on('fs.list', () => ({
    value: Object.keys(oldFiles).map(name => ({ name, kind: 'file' as const, size: 1, mtimeMs: 0, isLink: false })),
  }))
  on('fs.read', (_, e) => {
    if (opts.transcript !== undefined && e.path.endsWith(TRANSCRIPT)) {
      // ASCII only, so characters and bytes count alike.
      return { value: opts.transcript.slice(e.offset ?? 0, (e.offset ?? 0) + (e.length ?? opts.transcript.length)) }
    }
    const name = Object.keys(oldFiles).find(one => e.path.endsWith(one))

    return { value: name === undefined ? '' : (oldFiles[name] ?? '') }
  })
  on('fs.stat', () => ({
    value: { kind: 'file' as const, size: opts.transcript?.length ?? 0, mtimeMs: 0, isLink: false },
  }))

  on('ui.panes', () => ({
    value: panes.map(id => ({ id, title: id, isShown: true, isFocused: false, isPlaced: true })),
  }))
  on('ui.open', (_, e) => {
    if (!panes.includes(e.id)) {
      panes.push(e.id)
    }

    return { value: { isPlaced: true } }
  })
  on('ui.close', (_, e) => {
    panes.splice(panes.indexOf(e.id), 1)

    return { value: undefined }
  })
  on('prompt.read', () => ({ value: { text: opts.draft ?? '', cursor: (opts.draft ?? '').length } }))
  on('prompt.fill', (_, e) => {
    prompt.push({ text: e.text, mode: e.mode })

    return { isFilled: true }
  })
  on('model.complete', () => ({
    value: { isAnswered: true, text: JSON.stringify(opts.plan ?? {}), usage: {}, model: 'test' },
  }) as never)
  on('session.messages', () => ({ value: [...CHAT] }) as never)
  on('clock.now', () => ({ value: 1765700000000 }))
  on('session.id', () => ({ value: 'sess-1' }))
  on('session.root', () => ({ value: 'C:\\Users\\x\\Final' }))
  on('ui.toast', (_, e) => {
    toasts.push(String((e as { text?: unknown }).text ?? e))

    return { value: undefined }
  })
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  return { panes, prompt, toasts, stored: () => asNodes(mem.get('bookmarks')?.value) }
}

const run = (command: string, args = '') => ({ command, args }) as never
const start = { cwd: '/', surface: 'desktop', isInteractive: true } as const

const node = (id: string, fields: Partial<Node> = {}): Node => ({
  id,
  title: id,
  text: `${id} metni`,
  question: '',
  note: '',
  isStarred: false,
  parentId: null,
  order: 1,
  links: [],
  branch: null,
  branchAt: null,
  sessionId: 's0',
  project: 'Final',
  requestId: null,
  createdAt: 1,
  ...fields,
})

// ---------- the map's pure parts ----------

test('tree: move, reorder, no cycles, delete lifts children', () => {
  let list = [node('a', { order: 1 }), node('b', { order: 2 }), node('c', { order: 3 })]
  list = moveNode(list, 'b', 'a')
  list = moveNode(list, 'c', 'a')
  expect(list.find(n => n.id === 'c')?.parentId).toBe('a')
  // a cannot go under its own child
  expect(moveNode(list, 'a', 'b')).toBe(list)
  list = shiftNode(list, 'c', -1)
  const kids = list.filter(n => n.parentId === 'a').sort((x, y) => x.order - y.order).map(n => n.id)
  expect(kids).toEqual(['c', 'b'])
  list = removeNode(list, 'a')
  expect(list.map(n => n.parentId)).toEqual([null, null])
})

test('relations read from both sides, never twice', () => {
  let list = [node('a'), node('b'), node('c')]
  list = addLink(list, 'a', 'b', 'devami')
  list = addLink(list, 'a', 'c', 'ilgili')
  // the same symmetric relation from the other side is not added again
  expect(addLink(list, 'c', 'a', 'ilgili')).toBe(list)
  expect(relationsOf(list, 'b').map(r => [r.kind, r.isOutgoing, r.node.id])).toEqual([['devami', false, 'a']])
  expect(relationsOf(list, 'a')).toHaveLength(2)
})

test('copies merge, keeping relations and places', () => {
  const list = dedupe([
    node('a', { text: 'aynı  metin', createdAt: 1 }),
    node('b', { text: 'aynı metin', createdAt: 2, isStarred: true, links: [{ to: 'c', kind: 'ilgili' }] }),
    node('c', { createdAt: 3, links: [{ to: 'b', kind: 'devami' }] }),
  ])
  expect(list.map(n => n.id)).toEqual(['a', 'c'])
  expect(list[0]?.isStarred).toBe(true)
  expect(list[0]?.links).toEqual([{ to: 'c', kind: 'ilgili' }])
  expect(list[1]?.links).toEqual([{ to: 'a', kind: 'devami' }])
})

test('table of contents pairs each question with its whole answer', () => {
  const toc = tocOf([
    { role: 'user', text: 'Soru bir' },
    { role: 'assistant', text: 'Cevap' },
    { role: 'user', text: '', toolResults: [{}] },
    { role: 'assistant', text: 'devamı' },
    { role: 'user', text: '<command-name>/x</command-name>' },
    { role: 'user', text: 'Soru iki' },
  ])
  expect(toc.map(q => [q.number, q.question, q.answer])).toEqual([
    [1, 'Soru bir', 'devamı'],
    [2, 'Soru iki', ''],
  ])
})

test('the transcript file: every question, before and after a compaction', () => {
  const line = (record: object) => JSON.stringify(record)
  const text = [
    line({ type: 'user', message: { content: 'Ilk soru' } }),
    line({ type: 'assistant', message: { content: [{ type: 'text', text: 'Bakiyorum.' }, { type: 'tool_use' }] } }),
    line({ type: 'user', message: { content: [{ type: 'tool_result' }] } }),
    line({ type: 'assistant', message: { content: [{ type: 'text', text: 'Ilk cevap' }] } }),
    line({ type: 'assistant', isSidechain: true, message: { content: [{ type: 'text', text: 'alt ajan' }] } }),
    line({ type: 'user', isMeta: true, message: { content: 'not' } }),
    line({ type: 'api-request-blob', blob: '"type":"user"' }),
    line({ type: 'user', isCompactSummary: true, message: { content: 'This session is being continued' } }),
    line({ type: 'user', message: { content: '<command-name>/reload-plugins</command-name>' } }),
    line({ type: 'user', message: { content: '[Request interrupted by user]' } }),
    line({ type: 'user', message: { content: [{ type: 'text', text: '<pasted_content id="x">log</pasted_content id="x">\n\nbu ne?' }] } }),
    line({ type: 'assistant', message: { content: [{ type: 'text', text: 'Ikinci cevap' }] } }),
    '{"type":"user","message":{"content":"yarim satir',
  ].join('\n')
  expect(tocOf(rowsOfTranscript(text)).map(q => [q.question, q.answer])).toEqual([
    ['Ilk soru', 'Ilk cevap'],
    ['[yapıştırılan metin]\n\nbu ne?', 'Ikinci cevap'],
  ])
  expect(utf8Length('aç😀')).toBe(1 + 2 + 4)
})

test("Claude's plan: topics, new nodes from questions, links, branches", () => {
  const result = applyPlan(
    [node('a')],
    {
      topics: [{ key: 't1', title: 'Kaynaklar', parent: null }],
      place: [
        { id: 'a', parent: 't1' },
        { id: 'q2', parent: 't1' },
        { id: 'yok', parent: 't1' },
      ],
      links: [{ from: 'a', to: 'q2', kind: 'ilgili' }],
      branches: ['q2'],
    },
    {
      now: 5,
      sessionId: 's',
      project: 'p',
      questions: [{ number: 2, question: 'Dipnot?', answer: 'Sayfa altı.' }],
    },
  )
  const topic = result.list.find(n => n.title === 'Kaynaklar')
  const fromQ = result.list.find(n => n.question === 'Dipnot?')
  expect(topic).toBeDefined()
  expect(result.list.find(n => n.id === 'a')?.parentId).toBe(topic?.id)
  expect(fromQ?.parentId).toBe(topic?.id)
  expect(fromQ?.branch).toBe('open')
  expect(result.list.find(n => n.id === 'a')?.links).toEqual([{ to: fromQ?.id, kind: 'ilgili' }])
  expect([result.made, result.placed, result.linked, result.branched]).toEqual([2, 2, 1, 1])
})

// ---------- the mod in the app ----------

test('save, the quiet list, a page, connect and follow a connection', async ($, on) => {
  const { panes, stored } = engine(on)
  await $.session.start(start)

  expect((await $.command.run(run('kaydet'))).text).toBe("Chat Manager'a kaydedildi: Peki dipnotlar?")
  expect((await $.command.run(run('kaydet'))).text).toBe('Bu cevap zaten kayıtlı: Peki dipnotlar?')
  expect(panes).toEqual([])
  expect(stored()[0]?.question).toBe('Peki dipnotlar?')

  expect((await $.command.run(run('chat-manager'))).text).toBe('Chat Manager açıldı.')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const answer = stored()[0] as Node
  // It opens on the table of contents; the map is a tab away.
  expect(await ui.find({ type: "Button", key: "q-open:1" })).toBeDefined()
  await ui.press({ key: "tab:map" })

  // The list shows titles only: no actions until a page is open.
  expect(await ui.find({ type: 'Button', key: `open:${answer.id}` })).toBeDefined()
  expect(await ui.find({ type: 'Button', key: `link-btn:${answer.id}` })).toBeUndefined()
  expect(await ui.find({ type: 'Markdown', key: `md:${answer.id}` })).toBeUndefined()

  // A topic from the list.
  await ui.press({ key: 'add-topic' })
  await ui.input({ key: 'new-topic', text: 'Tez yazımı' })
  const topic = stored().find(n => n.title === 'Tez yazımı') as Node

  // The answer's page: the whole answer, two plain actions, the rest under "Diğer".
  await ui.press({ key: `open:${answer.id}` })
  expect(await ui.find({ type: 'Markdown', key: `md:${answer.id}` })).toBeDefined()
  expect(await ui.find({ type: 'Button', key: `link-btn:${answer.id}` })).toBeDefined()
  expect(await ui.find({ type: 'Button', key: `mv:${answer.id}` })).toBeUndefined()
  await ui.press({ key: `more:${answer.id}` })
  await ui.press({ key: `mv:${answer.id}` })
  await ui.select({ key: `move:${answer.id}`, value: topic.id })
  expect(stored().find(n => n.id === answer.id)?.parentId).toBe(topic.id)
  // Its path leads up to the topic.
  expect(await ui.find({ type: 'Button', key: `crumb:${topic.id}` })).toBeDefined()

  // A sub-topic under the topic, from the topic's page.
  await ui.press({ key: `crumb:${topic.id}` })
  await ui.press({ key: `more:${topic.id}` })
  await ui.press({ key: `child-btn:${topic.id}` })
  await ui.input({ key: `child:${topic.id}`, text: 'Kaynakça' })
  const sub = stored().find(n => n.title === 'Kaynakça') as Node
  expect(sub.parentId).toBe(topic.id)

  // Connect the answer to the sub-topic.
  await ui.press({ key: `go:kid:${topic.id}:${answer.id}` })
  await ui.press({ key: `link-btn:${answer.id}` })
  await ui.select({ key: `link-kind:${answer.id}`, value: 'devami' })
  await ui.select({ key: `link-to:${answer.id}`, value: sub.id })
  expect(stored().find(n => n.id === answer.id)?.links).toEqual([{ to: sub.id, kind: 'devami' }])

  // The connection shows on the other side too, and leads back.
  await ui.press({ key: `go:rel:${answer.id}:${sub.id}:devami:true` })
  expect(await ui.find({ type: 'Text', text: /^Kaynakça$/ })).toBeDefined()
  await ui.press({ key: `go:rel:${sub.id}:${answer.id}:devami:false` })
  expect(await ui.find({ type: 'Markdown', key: `md:${answer.id}` })).toBeDefined()

  // Back to the list: the tree, foldable.
  await ui.press({ key: 'back' })
  expect(await ui.find({ type: 'Button', key: `fold:${topic.id}` })).toBeDefined()
  await ui.press({ key: `fold:${topic.id}` })
  expect(await ui.find({ type: 'Button', key: `open:${sub.id}` })).toBeUndefined()
  await ui.press({ key: `fold:${topic.id}` })

  // Search shows matches with their path.
  await ui.input({ key: 'search', text: 'dipnot', kind: 'change' })
  expect(await ui.find({ type: 'Text', text: /^Tez yazımı$/ })).toBeDefined()
  await ui.input({ key: 'search', text: '', kind: 'change' })

  // Deleting the topic lifts its children to the top and returns to the list.
  await ui.press({ key: `open:${topic.id}` })
  await ui.press({ key: `more:${topic.id}` })
  await ui.press({ key: `del:${topic.id}` })
  await ui.press({ key: `confirm-del:${topic.id}` })
  expect(stored().every(n => n.parentId === null)).toBe(true)
  expect(await ui.find({ type: 'Button', key: 'add-topic' })).toBeDefined()

  await ui.press({ key: 'close' })
  expect(panes).toEqual([])
  await ui.unmount()
})

test('come back later: /sonra, the list, going back keeps the draft, done', async ($, on) => {
  const { prompt, stored } = engine(on, { draft: 'yarım kalmış yazım' })
  await $.session.start(start)

  expect((await $.command.run(run('sonra', 'Dipnot ayrıntısı'))).text).toBe(
    '↩ Sonra döneceğin konulara eklendi: Dipnot ayrıntısı',
  )
  const later = stored()[0] as Node
  expect(later.branch).toBe('open')

  await $.command.run(run('chat-manager'))
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'tab:branches' })
  expect(await ui.find({ type: 'Text', text: /^Dipnot ayrıntısı$/ })).toBeDefined()

  await ui.press({ key: `resume:${later.id}` })
  expect(prompt[0]?.mode).toBe('append')
  expect(prompt[0]?.text.startsWith('\n\n')).toBe(true)
  expect(prompt[0]?.text).toContain('«Dipnot ayrıntısı»')
  expect(prompt[0]?.text).toContain('Peki dipnotlar?')

  await ui.press({ key: `done:${later.id}` })
  expect(stored()[0]?.branch).toBe('done')
  expect(await ui.find({ type: 'Text', text: /1 konuya dönüldü/ })).toBeDefined()
  await ui.unmount()
})

test('table of contents reads the whole transcript, not the compacted conversation', async ($, on) => {
  const transcript = `${[
    JSON.stringify({ type: 'user', message: { content: 'Eski soru' } }),
    JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'Eski cevap' }] } }),
    JSON.stringify({ type: 'user', isCompactSummary: true, message: { content: 'This session is being continued' } }),
    JSON.stringify({ type: 'user', message: { content: 'Yeni soru' } }),
  ].join('\n')}\n`
  engine(on, { transcript })
  await $.session.start(start)
  await $.command.run(run('chat-manager'))
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'tab:toc' })
  expect(await ui.find({ type: 'Text', text: /^Eski soru$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^Yeni soru$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /This session/ })).toBeUndefined()
  await ui.unmount()
})

test('table of contents: the star stars and unstars; come back later from the answer', async ($, on) => {
  const { stored } = engine(on)
  await $.session.start(start)
  await $.command.run(run('chat-manager'))
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'tab:toc' })

  expect(await ui.find({ type: 'Button', key: 'q-open:1' })).toBeDefined()
  expect(await ui.find({ type: 'Button', key: 'q-open:2' })).toBeDefined()

  // ☆ → ★: saved, starred.
  await ui.press({ key: 'q-star:1' })
  expect(stored()[0]?.question).toBe('Kaynakça nasıl yazılır?')
  expect(stored()[0]?.isStarred).toBe(true)
  expect(await ui.find({ type: 'Button', key: 'q-star:1', label: '★' } as never)).toBeDefined()
  // ★ → ☆: a save that held nothing else leaves the map.
  await ui.press({ key: 'q-star:1' })
  expect(stored()).toEqual([])

  // Kept when it holds more than the star (here: a note).
  await ui.press({ key: 'q-star:1' })
  const id = stored()[0]?.id as string
  await ui.press({ key: 'q-open:1' })
  expect(await ui.find({ type: 'Markdown', key: 'q-md:1' })).toBeDefined()
  await ui.press({ key: 'q-show:1' })
  await ui.press({ key: `more:${id}` })
  await ui.press({ key: `notebtn:${id}` })
  await ui.input({ key: `note:${id}`, text: 'önemli' })
  await ui.press({ key: 'tab:toc' })
  await ui.press({ key: 'q-star:1' })
  expect(stored()[0]?.isStarred).toBe(false)
  expect(stored()[0]?.note).toBe('önemli')

  // "Sonra döneceğim" sits under the opened answer.
  await ui.press({ key: 'q-open:2' })
  await ui.press({ key: 'q-later:2' })
  expect(stored().find(n => n.question === 'Peki dipnotlar?')?.branch).toBe('open')
  await ui.unmount()
})

test('✨ Düzenle applies Claude’s plan, Geri al undoes it', async ($, on) => {
  const { stored } = engine(on, {
    plan: {
      topics: [{ key: 't1', title: 'Akademik yazım', parent: null }],
      place: [
        { id: 'q1', parent: 't1' },
        { id: 'q2', parent: 't1' },
      ],
      links: [{ from: 'q1', to: 'q2', kind: 'ilgili' }],
      branches: ['q2'],
    },
  })
  await $.session.start(start)
  await $.command.run(run('chat-manager'))
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  await ui.press({ key: 'organize' })
  expect(stored().map(n => n.title).sort()).toEqual(['Akademik yazım', 'Kaynakça nasıl yazılır?', 'Peki dipnotlar?'])
  expect(stored().filter(n => n.branch === 'open')).toHaveLength(1)
  expect(await ui.find({ type: 'Button', key: 'undo' })).toBeDefined()

  await ui.press({ key: 'undo' })
  expect(stored()).toEqual([])
  expect(await ui.find({ type: 'Button', key: 'undo' })).toBeUndefined()
  await ui.unmount()
})

test('old saves come in; folders become topics; copies merge', async ($, on) => {
  const old = {
    bookmarks: [
      { id: 'old-1', title: 'Eski kayıt', text: 'eski metin', folder: 'Ödev', sessionId: 's0', project: 'Final', requestId: null, createdAt: 10 },
      { id: 'old-2', title: 'Kopya', text: 'eski  metin', folder: null, sessionId: 's0', project: 'Final', requestId: null, createdAt: 20 },
    ],
    folders: ['Ödev'],
  }
  const { stored } = engine(on, { oldFiles: { 'chat-manager_yerel-modlar-65ef945b1ee1.json': JSON.stringify(old) } })
  await $.session.start(start)

  const list = stored()
  const topic = list.find(n => n.title === 'Ödev')
  expect(topic?.text).toBe('')
  expect(list.filter(n => n.text === 'eski metin' || n.text === 'eski  metin')).toHaveLength(1)
  expect(list.find(n => n.id === 'old-1')?.parentId).toBe(topic?.id)
})

test('the button opens and closes the side pane, wherever it sits', async ($, on) => {
  const { panes } = engine(on)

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
    await button.pointer({ type: 'down', x: 1, y: 0, button: 'left' })
    expect(panes).toEqual(['chat-manager'])
    await button.pointer({ type: 'down', x: 1, y: 0, button: 'left' })
    expect(panes).toEqual([])
    await button.unmount()
  }
})

test('table of contents: a title of your own, from ✎ or the chat’s right-click menu', async ($, on) => {
  const { panes, stored } = engine(on)
  await $.session.start(start)
  await $.command.run(run('chat-manager'))
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'tab:toc' })

  // ✎ → a title; the question stays under it when opened.
  await ui.press({ key: 'q-rename:1' })
  await ui.input({ key: 'q-title:1', text: 'APA kaynakça' })
  expect(await ui.find({ type: 'Text', text: /^APA kaynakça$/ })).toBeDefined()
  await ui.press({ key: 'q-open:1' })
  expect(await ui.find({ type: 'Text', text: /Soru: Kaynakça nasıl yazılır\?/ })).toBeDefined()

  // Starring it puts it on the map under that title.
  await ui.press({ key: 'q-star:1' })
  expect(stored()[0]?.title).toBe('APA kaynakça')
  // Renaming a saved one renames it on the map too; empty goes back to the question.
  await ui.press({ key: 'q-rename:1' })
  await ui.input({ key: 'q-title:1', text: '' })
  expect(await ui.find({ type: 'Text', text: /^APA kaynakça$/ })).toBeUndefined()
  expect(stored()[0]?.title).toBe('Kaynakça nasıl yazılır?')
  await ui.press({ key: 'close' })
  expect(panes).toEqual([])

  // From the chat: right-click on the question opens the pane, editing its title.
  const question = await $.ui.mount({
    plugin: 'chat-manager',
    component: 'UserMessage',
    requestId: 'u2',
    surface: 'desktop',
    props: { text: 'Peki dipnotlar?', origin: 'person', isExpanded: false } as never,
  })
  const menu = await $.ui.mount({
    plugin: 'chat-manager',
    component: 'ContextMenu',
    requestId: 'menu',
    surface: 'desktop',
    props: { row: { component: 'UserMessage', requestId: 'u2' } },
  })
  await menu.press({ key: 'rename-question' })
  expect(panes).toEqual(['chat-manager'])
  expect(await ui.find({ type: 'Input', key: 'q-title:2' })).toBeDefined()
  await ui.input({ key: 'q-title:2', text: 'Dipnot kuralları' })
  expect(await ui.find({ type: 'Text', text: /^Dipnot kuralları$/ })).toBeDefined()
  await menu.unmount()
  await question.unmount()
  await ui.unmount()
})

test('command replies are for the screen only', async ($, on) => {
  engine(on)
  await $.session.start(start)
  expect((await $.command.run(run('kaydet'))).isTextDisplayOnly).toBe(true)
  expect((await $.command.run(run('chat-manager'))).isTextDisplayOnly).toBe(true)
})

test('the map starts with every topic folded, then stays as you left it', async ($, on) => {
  const { panes } = engine(on, {
    seed: {
      bookmarks: [
        node('t', { title: 'Konu', text: '' }),
        node('c', { title: 'Alt kayıt', parentId: 't' }),
        node('d', { title: 'Torun', parentId: 'c' }),
      ],
    },
  })
  await $.session.start(start)
  await $.command.run(run('chat-manager'))
  let ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'tab:map' })
  expect(await ui.find({ type: 'Button', key: 'open:t' })).toBeDefined()
  expect(await ui.find({ type: 'Button', key: 'open:c' })).toBeUndefined()

  // Opened one level; the one below stays folded.
  await ui.press({ key: 'fold:t' })
  expect(await ui.find({ type: 'Button', key: 'open:c' })).toBeDefined()
  expect(await ui.find({ type: 'Button', key: 'open:d' })).toBeUndefined()

  // Closed and opened again: as it was left.
  await $.command.run(run('chat-manager'))
  expect(panes).toEqual([])
  await ui.unmount()
  await $.command.run(run('chat-manager'))
  ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'tab:map' })
  expect(await ui.find({ type: 'Button', key: 'open:c' })).toBeDefined()
  expect(await ui.find({ type: 'Button', key: 'open:d' })).toBeUndefined()
  await ui.unmount()
})
