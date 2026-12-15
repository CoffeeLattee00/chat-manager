import { atom, read, update } from 'claude-code'
import type { EngineInterface as Engine, Register, RenderElement } from 'claude-code'

import type { Editing, LinkKind, Node, Tab, View } from '../types'
import type { Row } from './graph'
import {
  LINK_KINDS,
  PLAN_SCHEMA,
  addLink,
  ancestorsOf,
  applyPlan,
  asNodes,
  asStrings,
  childrenOf,
  clean,
  cut,
  dateOf,
  dayOf,
  dedupe,
  descendantsOf,
  fileSafe,
  isTopic,
  matches,
  moveNode,
  parsePlan,
  pathOf,
  planPrompt,
  previewOf,
  projectName,
  relationLabel,
  relationsOf,
  removeLink,
  removeNode,
  shiftNode,
  textKey,
  titleOf,
  rowsOfTranscript,
  toMarkdown,
  tocOf,
  utf8Length,
} from './graph'

const PANE = 'chat-manager'
const MAX_NODES = 800
const ACCENT = '#d97757'
const ROW_HOVER = 'rgba(127, 127, 127, 0.08)'
// Gutter widths beside the message box: the full button fits from ROOMY,
// the slim one (no inner padding) from SLIM; below that it stands above.
const ROOMY_COLUMNS = 5
const SLIM_COLUMNS = 2
// The model that organizes the map.
const ORGANIZER = 'sonnet'

// Change a tag when that value's fields change: it declines what an earlier
// version stored in the session, which outlives a reload.
const nodes = atom({ plugin: 'chat-manager', key: 'nodes' } as const, [], { shape: 'nodes-1' })
const INITIAL_VIEW: View = {
  tab: 'toc',
  query: '',
  openId: null,
  isMore: false,
  expanded: [],
  editing: null,
  linkKind: 'ilgili',
  isAddingTopic: false,
  tocOpen: null,
  tocEditing: null,
  isThinking: false,
}
const view = atom({ plugin: 'chat-manager', key: 'view' } as const, INITIAL_VIEW, {
  shape: 'view-8',
})
const canUndo = atom({ plugin: 'chat-manager', key: 'canUndo' } as const, false, {
  shape: 'undo-1',
})
const tocTitles = atom({ plugin: 'chat-manager', key: 'tocTitles' } as const, {}, { shape: 'toc-titles-1' })

// A question of the table of contents, across reloads: its conversation and number.
const tocKey = (sessionId: string, number: number) => `${sessionId}#${number}`

// ---------- engine calls (top-level, as the validator requires) ----------

// Pull the shared (all sessions) map into this session's state.
async function sync($: Engine) {
  const list = asNodes(await $.store.get('bookmarks'))
  const undo = await $.store.get('undo')
  await update($, nodes, () => list)
  await update($, canUndo, () => Array.isArray(undo))
  const titles = asTitles(await $.store.get('toc-titles'))
  await update($, tocTitles, () => titles)
  // Which topics are open, as the person left them, in every conversation.
  const expanded = asStrings(await $.store.get('expanded'))
  await setView($, v => ({ ...v, expanded }))
}

// Opens or folds topics on the map, and remembers it for next time.
async function setExpanded($: Engine, change: (ids: readonly string[]) => string[]) {
  const ids = [...new Set(change((await readView($)).expanded))]
  await setView($, v => ({ ...v, expanded: ids }))
  await $.store.set('expanded', ids)
}

function asTitles(raw: unknown): Record<string, string> {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return {}
  }

  return Object.fromEntries(
    Object.entries(raw as Record<string, unknown>).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
  )
}

// Gives a question of the table of contents a title of the person's (empty:
// back to the question itself); a save of its answer on the map takes it too.
async function renameQuestion($: Engine, q: { number: number; question: string; answer: string }, raw: string) {
  const title = cut(raw.trim(), 80)
  const key = tocKey(await $.session.id(), q.number)
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const held = await $.store.get('toc-titles', { isVersioned: true })
    const titles = asTitles(held.value)
    if (title) {
      titles[key] = title
    } else {
      delete titles[key]
    }
    const { isSet } = await $.store.set('toc-titles', titles, { ifVersion: held.version })
    if (isSet) {
      await update($, tocTitles, () => titles)
      break
    }
  }
  const answerKey = textKey(q.answer)
  if (answerKey) {
    await mutate($, list =>
      list.map(one =>
        !isTopic(one) && textKey(one.text) === answerKey ? { ...one, title: title || titleOf(q.question) } : one,
      ),
    )
  }
  await setView($, v => ({ ...v, tocEditing: null }))
}

// From the chat's right-click menu: the table of contents, with the title of
// the question this message belongs to open for editing.
async function startRename($: Engine, text: string, role: 'user' | 'assistant') {
  const flat = clean(text)
  const probe = flat.slice(0, 80)
  const questions = await questionsOf($)
  const found = [...questions].reverse().find(q =>
    role === 'user'
      ? clean(q.question) === flat || (probe.length > 0 && clean(q.question).startsWith(probe))
      : probe.length > 0 && (clean(q.answer).includes(probe) || flat.includes(clean(q.answer).slice(0, 80))),
  )
  if (found === undefined) {
    $.ui.toast("Bu mesaj İçindekiler'de bulunamadı.")

    return
  }
  await setView($, v => ({ ...v, tab: 'toc', tocOpen: null, tocEditing: found.number, editing: null }))
  if (!(await isPaneOpen($))) {
    await sync($)
    await $.ui.open({ id: PANE, title: 'Chat Manager' })
  }
  await $.ui.scroll({ to: { key: `q:${found.number}` }, in: PANE, block: 'center' }).catch(() => undefined)
}

// Read-modify-write on the shared store, retried if another session wrote
// in between.
async function mutate($: Engine, change: (list: Node[]) => Node[]) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const held = await $.store.get('bookmarks', { isVersioned: true })
    const list = change(asNodes(held.value)).slice(-MAX_NODES)
    const { isSet } = await $.store.set('bookmarks', list, { ifVersion: held.version })

    if (isSet) {
      await update($, nodes, () => list)

      return list
    }
  }

  throw new Error('Değişiklik kaydedilemedi, tekrar deneyin.')
}

async function setView($: Engine, change: (current: View) => View) {
  await update($, view, current => change({ ...INITIAL_VIEW, ...current }))
}

async function readView($: Engine): Promise<View> {
  return { ...INITIAL_VIEW, ...(await read($, view)) }
}

async function newNode($: Engine, fields: Partial<Node>): Promise<Node> {
  const createdAt = await $.clock.now()

  return {
    id: `${createdAt}-${Math.random().toString(36).slice(2, 8)}`,
    title: 'Başlıksız',
    text: '',
    question: '',
    note: '',
    isStarred: false,
    parentId: null,
    order: createdAt,
    links: [],
    branch: null,
    branchAt: null,
    sessionId: await $.session.id(),
    project: projectName(await $.session.root()),
    requestId: null,
    createdAt,
    ...fields,
  }
}

// This conversation's questions and Claude's answers.
// The transcript file read so far: it only grows, so each read takes the new
// lines alone. Starts over on a reload, or when the file is another one.
const transcript: { path: string; offset: number; rows: Row[] } = { path: '', offset: 0, rows: [] }
// $.fs.read's most bytes a call.
const CHUNK = 4 * 1024 * 1024

// The engine names the file; where it cannot, it is where Claude Code keeps
// them: ~/.claude/projects/<the folder's path, each other character a dash>/<session>.jsonl.
async function transcriptPathOf($: Engine) {
  try {
    const { transcriptPath } = await $.session.info()
    if (transcriptPath) {
      return transcriptPath
    }
  } catch {
    // An engine without session.info: the path below.
  }
  const folder = (await $.session.root()).replace(/[^A-Za-z0-9]/g, '-')
  const path = `${await homeOf($)}\\.claude\\projects\\${folder}\\${await $.session.id()}.jsonl`

  return (await $.fs.exists(path)) ? path : ''
}

// Every message of this conversation, from the transcript file on disk: the
// live conversation holds only a summary of what a compaction replaced.
// undefined where there is no file to read.
async function transcriptRows($: Engine): Promise<Row[] | undefined> {
  const transcriptPath = await transcriptPathOf($)
  if (!transcriptPath) {
    return undefined
  }
  const size = (await $.fs.stat(transcriptPath)).size
  if (transcript.path !== transcriptPath || size < transcript.offset) {
    transcript.path = transcriptPath
    transcript.offset = 0
    transcript.rows = []
  }
  while (transcript.offset < size) {
    const chunk = await $.fs.read(transcriptPath, { offset: transcript.offset, length: CHUNK })
    // Whole lines only: the last one may still be being written, and a read
    // can cut a character at its end.
    const end = chunk.lastIndexOf('\n')
    if (end < 0) {
      break
    }
    const whole = chunk.slice(0, end + 1)
    transcript.rows.push(...rowsOfTranscript(whole))
    transcript.offset += utf8Length(whole)
  }

  return transcript.rows
}

// This conversation's questions and Claude's answers, from its first message.
async function questionsOf($: Engine) {
  const fromFile = await transcriptRows($).catch(() => undefined)
  if (fromFile !== undefined) {
    return tocOf(fromFile)
  }
  const rows = await $.session.messages({ last: 500 })

  return tocOf(Array.isArray(rows) ? rows : [])
}

// The question an answer replied to, found in this conversation.
async function questionFor($: Engine, answer: string) {
  const key = textKey(answer).slice(0, 120)

  return (await questionsOf($)).find(q => key && textKey(q.answer).includes(key))?.question ?? ''
}

type Saved = { node: Node; isNew: boolean }

// Saves an answer quietly (the pane opens only when the person asks). An
// answer already on the map is not added again; asked as a branch, the one
// there becomes one.
async function saveAnswer(
  $: Engine,
  args: { text: string; title?: string; question?: string; requestId: string | null; isBranch?: boolean },
): Promise<Saved> {
  const now = await $.clock.now()
  const fresh = await newNode($, {
    title: args.title?.trim() || titleOf(args.question || args.text),
    text: args.text,
    question: args.question ?? (await questionFor($, args.text)),
    requestId: args.requestId,
    branch: args.isBranch ? 'open' : null,
    branchAt: args.isBranch ? now : null,
  })
  let existing: Node | undefined
  await mutate($, list => {
    existing = list.find(one => !isTopic(one) && textKey(one.text) === textKey(fresh.text))
    if (existing === undefined) {
      return [...list, fresh]
    }

    return args.isBranch
      ? list.map(one =>
          one.id === existing?.id && one.branch !== 'open' ? { ...one, branch: 'open', branchAt: now } : one,
        )
      : list
  })

  return { node: existing ?? fresh, isNew: existing === undefined }
}

function savedText(saved: Saved, isBranch: boolean) {
  if (isBranch) {
    return `↩ Sonra döneceğin konulara eklendi: ${saved.node.title}`
  }

  return saved.isNew
    ? `Chat Manager'a kaydedildi: ${saved.node.title}`
    : `Bu cevap zaten kayıtlı: ${saved.node.title}`
}

async function addTopic($: Engine, raw: string, parentId: string | null) {
  const title = cut(raw.trim(), 80)

  if (title) {
    const list = await read($, nodes)
    const node = await newNode($, { title, parentId })
    node.order = Math.max(0, ...childrenOf(list, parentId).map(one => one.order)) + 1
    await mutate($, all => [...all, node])
    await setView($, v => ({ ...v, isAddingTopic: false, editing: null }))
    if (parentId !== null) {
      await setExpanded($, ids => [...ids, parentId])
    }
  } else {
    await setView($, v => ({ ...v, isAddingTopic: false, editing: null }))
  }
}

async function patch($: Engine, id: string, change: Partial<Node>) {
  await mutate($, list => list.map(one => (one.id === id ? { ...one, ...change } : one)))
}

// The table of contents' star: saves the answer starred, or takes the star
// off. A node that held nothing but that star leaves the map with it.
async function toggleStar($: Engine, q: { number: number; question: string; answer: string }) {
  const key = textKey(q.answer)
  const list = await read($, nodes)
  const found = list.find(one => !isTopic(one) && textKey(one.text) === key)

  if (found === undefined) {
    const saved = await saveAnswer($, { text: q.answer, question: q.question, requestId: null })
    const given = (await read($, tocTitles))[tocKey(await $.session.id(), q.number)]
    await patch($, saved.node.id, given ? { isStarred: true, title: given } : { isStarred: true })

    return
  }
  if (!found.isStarred) {
    await patch($, found.id, { isStarred: true })

    return
  }
  const isBare =
    found.parentId === null &&
    found.note === '' &&
    found.branch === null &&
    childrenOf(list, found.id).length === 0 &&
    relationsOf(list, found.id).length === 0
  await mutate($, current =>
    isBare ? removeNode(current, found.id) : current.map(one => (one.id === found.id ? { ...one, isStarred: false } : one)),
  )
}

async function setBranch($: Engine, id: string, branch: Node['branch']) {
  const now = await $.clock.now()
  await patch($, id, { branch, branchAt: branch === null ? null : now })
}

// Opens a node on the map: its tab, its ancestors unfolded, it in view.
async function focusNode($: Engine, id: string) {
  const list = await read($, nodes)
  const above = new Set(ancestorsOf(list, id).map(one => one.id))
  await setView($, v => ({
    ...v,
    tab: 'map',
    query: '',
    openId: id,
    isMore: false,
    editing: null,
  }))
  // The way to it is opened on the map.
  await setExpanded($, ids => [...ids, ...above])
  // A page starts at its top. Only a nicety: it is open whether or not the pane moves.
  await $.ui.scroll({ to: 'start', in: PANE }).catch(() => undefined)
}

// From a page back to the list, with the node it showed in view.
async function backToList($: Engine) {
  const { openId } = await readView($)
  await setView($, v => ({ ...v, openId: null, isMore: false, editing: null }))
  if (openId !== null) {
    await $.ui.scroll({ to: { key: `node:${openId}` }, in: PANE, block: 'center' }).catch(() => undefined)
  }
}

// Back to a branch left for later: a message to Claude, ready in the box.
async function resumeBranch($: Engine, node: Node) {
  const list = await read($, nodes)
  const path = pathOf(list, node.id)
  const lines = [
    `Daha önce ayrıldığımız şu konuya geri dönelim: «${node.title}»${path ? ` (${path})` : ''}.`,
    node.question ? `O sırada sorduğum: ${cut(clean(node.question), 300)}` : '',
    node.text ? `Senin cevabından hatırlatma: ${cut(clean(node.text), 500)}` : '',
    node.note ? `Notum: ${node.note}` : '',
    'Buradan devam edelim.',
  ].filter(Boolean)
  // Added after whatever is typed already, never over it.
  const draft = (await $.prompt.read()).text
  const gap = draft.trim().length === 0 ? '' : draft.endsWith('\n') ? '\n' : '\n\n'
  const result = await $.prompt.fill({ text: `${gap}${lines.join('\n')}`, mode: 'append' })
  $.ui.toast(result.isFilled ? 'Hatırlatma yazı kutusuna eklendi; göndermen yeterli.' : 'Yazı kutusuna yazılamadı.')
}

async function copy($: Engine, node: Node, surface: string) {
  const result = await $.ui.copy({ text: node.text || node.title, surface: surface as never })
  $.ui.toast(result.isCopied ? 'Panoya kopyalandı.' : 'Kopyalanamadı.')
}

async function insertIntoPrompt($: Engine, node: Node) {
  const quoted = (node.text || node.title).replace(/^/gm, '> ')
  const result = await $.prompt.fill({ text: `${quoted}\n\n`, mode: 'insert' })
  if (!result.isFilled) {
    $.ui.toast('Yazı kutusuna eklenemedi; Kopyala ile deneyebilirsin.')
  }
}

async function exportMarkdown($: Engine) {
  const list = await read($, nodes)
  if (list.length === 0) {
    $.ui.toast('Dışa aktarılacak bir şey yok.')

    return
  }
  const now = await $.clock.now()
  const name = `${fileSafe('Chat Manager')} ${dayOf(now)}.md`
  await $.fs.write(`${await homeOf($)}\\Documents\\Chat Manager\\${name}`, toMarkdown(list, now))
  $.ui.toast(`Kaydedildi: Belgeler\\Chat Manager\\${name} (diyagramıyla)`)
}

// Claude reads the map and this conversation and proposes topics, places,
// relations and open branches; applied at once, undone with one press.
async function organize($: Engine) {
  const v = await readView($)
  if (v.isThinking) {
    return
  }
  await setView($, x => ({ ...x, isThinking: true }))
  try {
    const list = asNodes(await $.store.get('bookmarks'))
    const questions = await questionsOf($)
    if (list.length === 0 && questions.length === 0) {
      $.ui.toast('Düzenlenecek bir şey yok: önce bir şeyler kaydet ya da sohbet et.')

      return
    }
    const reply = await $.model.complete({
      model: ORGANIZER,
      prompt: planPrompt(list, questions),
      schema: PLAN_SCHEMA,
      maxTokens: 8000,
      effort: 'medium',
      timeoutMs: 120000,
    })
    if (!reply.isAnswered) {
      $.ui.toast(`Claude cevap veremedi (${reply.reason}).`)

      return
    }
    const plan = parsePlan(reply.text)
    if (plan === null) {
      $.ui.toast('Claude\'un önerisi okunamadı, tekrar dene.')

      return
    }
    const ctx = {
      now: await $.clock.now(),
      sessionId: await $.session.id(),
      project: projectName(await $.session.root()),
      questions,
    }
    let summary = { made: 0, placed: 0, linked: 0, branched: 0 }
    let before: Node[] = []
    await mutate($, current => {
      before = current
      const result = applyPlan(current, plan, ctx)
      summary = result

      return result.list
    })
    await $.store.set('undo', before)
    await update($, canUndo, () => true)
    $.ui.toast(
      `Claude düzenledi: ${summary.made} yeni düğüm, ${summary.placed} yerleşim, ${summary.linked} ilişki, ${summary.branched} açık dal. Beğenmezsen "Geri al".`,
    )
  } finally {
    await setView($, x => ({ ...x, isThinking: false }))
  }
}

async function undoOrganize($: Engine) {
  const before = await $.store.get('undo')
  if (!Array.isArray(before)) {
    return
  }
  await mutate($, () => asNodes(before))
  await $.store.delete('undo')
  await update($, canUndo, () => false)
  $.ui.toast('Claude\'un düzenlemesi geri alındı.')
}

// The user's home folder (C:\Users\<name>), read off where the plugin or the
// session lives.
async function homeOf($: Engine) {
  const pattern = /^([A-Za-z]:[\\/]Users[\\/][^\\/]+)/

  return (
    $.plugin.root.match(pattern)?.[1] ??
    (await $.session.root()).match(pattern)?.[1] ??
    $.plugin.root
  )
}

// One-time import of what earlier installs saved (the first "yer-imi" mod,
// Chat Manager from a local folder), when this store is still empty.
async function importOld($: Engine) {
  if ((await $.store.keys()).length > 0) {
    return
  }
  const dir = `${await homeOf($)}\\.claude\\plugins\\store`
  if (!(await $.fs.exists(dir))) {
    return
  }
  const old = (await $.fs.list(dir)).filter(
    one => one.kind === 'file' && /^(yer-imi|chat-manager)_.*\.json$/.test(one.name),
  )
  const found: Node[] = []
  const dirs: string[] = []
  for (const file of old) {
    try {
      const data = JSON.parse(await $.fs.read(`${dir}\\${file.name}`)) as {
        bookmarks?: unknown
        folders?: unknown
      }
      found.push(...asNodes(data.bookmarks))
      dirs.push(...asStrings(data.folders))
    } catch {
      // An unreadable old file is skipped.
    }
  }
  if (found.length === 0 && dirs.length === 0) {
    return
  }
  const unique = [...new Map(found.map(one => [one.id, one])).values()]
  await mutate($, list => [...list, ...unique])
  await $.store.set('folders', [...new Set(dirs)])
  $.ui.toast(`${unique.length} kayıt Chat Manager'a aktarıldı.`)
}

// Folders, from before the map: each becomes a topic holding its saves.
async function foldersToTopics($: Engine) {
  if ((await $.store.get('folders-moved')) === true) {
    return
  }
  const named = asStrings(await $.store.get('folders'))
  const now = await $.clock.now()
  await mutate($, list => {
    const inUse = list
      .map(one => (one as Node & { folder?: unknown }).folder)
      .filter((one): one is string => typeof one === 'string' && one.length > 0)
    const names = [...new Set([...named, ...inUse])]
    const topics: Node[] = names.map((title, i) => ({
      id: `folder-${now}-${i}`,
      title,
      text: '',
      question: '',
      note: '',
      isStarred: false,
      parentId: null,
      order: i + 1,
      links: [],
      branch: null,
      branchAt: null,
      sessionId: '',
      project: '',
      requestId: null,
      createdAt: now,
    }))
    const topicOf = new Map(topics.map(one => [one.title, one.id]))

    return [
      ...topics,
      ...list.map(one => {
        const { folder, ...rest } = one as Node & { folder?: unknown }
        const parent = typeof folder === 'string' ? topicOf.get(folder) : undefined

        return parent !== undefined && rest.parentId === null ? { ...rest, parentId: parent } : (rest as Node)
      }),
    ]
  })
  await $.store.set('folders-moved', true)
}

// Copies made before duplicates were refused, merged once.
async function removeDuplicates($: Engine) {
  const list = asNodes(await $.store.get('bookmarks'))

  if (dedupe(list).length < list.length) {
    const after = await mutate($, dedupe)
    $.ui.toast(`${list.length - after.length} kopya kayıt temizlendi.`)
  }
}

async function isPaneOpen($: Engine) {
  return (await $.ui.panes()).some(one => one.id === PANE)
}

async function closePane($: Engine) {
  if (await isPaneOpen($)) {
    await $.ui.close({ id: PANE })
  }
}

// The side pane on the right, opened the app's usual way.
async function openPane($: Engine) {
  await sync($)
  await setView($, v => ({ ...v, editing: null, isAddingTopic: false }))
  await $.ui.open({ id: PANE, title: 'Chat Manager' })
}

// Open the pane, or close it when it is open at all (shown, a tab behind
// another, or minimized).
async function togglePane($: Engine) {
  if (await isPaneOpen($)) {
    await closePane($)

    return false
  }
  await openPane($)

  return true
}

// The last answer of this conversation, with the drawn block that holds it.
async function lastAnswer($: Engine, seen: ReadonlyMap<string, string>) {
  const questions = await questionsOf($)
  const last = [...questions].reverse().find(q => q.answer)
  if (last === undefined) {
    return undefined
  }
  const whole = clean(last.answer)
  const requestId =
    [...seen.entries()].reverse().find(([, text]) => {
      const flat = clean(text)

      return flat.length > 0 && (whole.includes(flat.slice(0, 80)) || flat.includes(whole.slice(0, 80)))
    })?.[0] ?? null

  return { ...last, requestId }
}

// ---------- hooks ----------

export const register: Register = on => {
  // requestId of each assistant block drawn in this session -> its text,
  // in the order first seen (newest last).
  const seen = new Map<string, string>()
  // requestId of each of the person's messages drawn -> its text.
  const asked = new Map<string, string>()

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'kaydet',
      description: "Son Claude cevabını Chat Manager'a kaydet (isteğe bağlı: başlık)",
    })
    await $.command.register({
      name: 'sonra',
      description: 'Son cevabı "sonra döneceğim" listesine ekle (isteğe bağlı: başlık)',
    })
    await $.command.register({ name: 'chat-manager', description: 'Chat Manager panelini aç ya da kapat' })
    await importOld($)
    await foldersToTopics($)
    await removeDuplicates($)
    await sync($)

    return next(e)
  })

  // Remember which drawn block holds which text. Draws the message unchanged.
  on('ui.render', { component: 'AssistantMessage' }, ($, e, next) => {
    // Map.set on a known key keeps its place, so the order stays "first seen".
    if (e.props.text.trim().length > 0) {
      seen.set(e.requestId, e.props.text)
    }

    return next(e)
  })

  // The same for the person's own messages: their questions.
  on('ui.render', { component: 'UserMessage' }, ($, e, next) => {
    if (e.props.text.trim().length > 0) {
      asked.set(e.requestId, e.props.text)
    }

    return next(e)
  })

  for (const command of ['kaydet', 'sonra'] as const) {
    on('command.run', { command }, async ($, e) => {
      const last = await lastAnswer($, seen)
      if (last === undefined) {
        return { text: 'Kaydedilecek bir Claude cevabı bulunamadı.', isTextDisplayOnly: true }
      }
      const isBranch = command === 'sonra'
      const saved = await saveAnswer($, {
        text: last.answer,
        title: e.args,
        question: last.question,
        requestId: last.requestId,
        isBranch,
      })

      return { text: savedText(saved, isBranch), isTextDisplayOnly: true }
    })
  }

  on('command.run', { command: 'chat-manager' }, async $ => {
    const isOpen = await togglePane($)

    return { text: isOpen ? 'Chat Manager açıldı.' : 'Chat Manager kapandı.', isTextDisplayOnly: true }
  })

  // The round button in the chat's bottom-right corner; a click toggles the
  // pane. The cell fills the whole gutter beside the message box, so its
  // right edge is the chat's right edge, and the button sits there; with no
  // gutter it stands right above the message box.
  on('ui.render', { component: 'BesidePrompt' }, ($, e, next) => {
    const canFloat = e.props.floatColumns >= 4 && e.props.floatRows >= 1

    if (!canFloat || (e.surface !== 'desktop' && e.surface !== 'terminal')) {
      return next(e)
    }
    const { Box, Client } = $.ui.resolve({ ...e, surface: e.surface })
    const gutter = Math.max(0, e.props.maxColumns)
    const seat = gutter >= ROOMY_COLUMNS ? 'corner' : gutter >= SLIM_COLUMNS ? 'slim' : 'above'

    const button = (
      <Client
        key="opener"
        module="./opener.tsx"
        props={{ isFramed: e.surface === 'desktop', isSlim: seat === 'slim' }}
      />
    )

    return (
      <Box width={gutter}>
        {seat === 'above' ? (
          <Box position="absolute" anchor="above" right={0} bottom={0}>
            {button}
          </Box>
        ) : (
          <Box position="absolute" right={seat === 'corner' ? 1 : 0} bottom={0}>
            {button}
          </Box>
        )}
      </Box>
    )
  })

  // ☰ opens or closes the side pane.
  on('ui.message', { element: 'opener' }, async $ => {
    await togglePane($)

    return {}
  })

  // Desktop app: right-click on a Claude reply -> save it, or save it as a
  // branch to come back to.
  on('ui.render', { component: 'ContextMenu' }, ($, e, next) => {
    const row = e.props.row
    const selected = e.props.selection?.text?.trim()

    // On a question of the person's: only its title.
    if (row?.component === 'UserMessage') {
      const question = asked.get(row.requestId) ?? ''
      if (question.trim().length === 0) {
        return next(e)
      }
      const { Button } = $.ui.resolve(e)

      return (
        <Button key="rename-question" onPress={() => startRename($, question, 'user')}>
          ✎ Başlığı değiştir
        </Button>
      )
    }
    if (row?.component !== 'AssistantMessage') {
      return next(e)
    }
    const text = seen.get(row.requestId) ?? selected ?? ''
    if (text.trim().length === 0) {
      return next(e)
    }
    const { Box, Button } = $.ui.resolve(e)

    const save = async (useSelection: boolean, isBranch: boolean) => {
      const body = useSelection && selected ? selected : text
      const saved = await saveAnswer($, { text: body, requestId: row.requestId, isBranch })
      $.ui.toast(savedText(saved, isBranch))
    }

    return (
      <Box flexDirection="column">
        <Button key="save" onPress={() => save(false, false)}>
          ☆ Chat Manager'a kaydet
        </Button>
        <Button key="save-branch" onPress={() => save(false, true)}>
          ↩ Sonra döneceğim
        </Button>
        {selected !== undefined && selected.length > 0 && (
          <Button key="save-selection" onPress={() => save(true, false)}>
            ☆ Seçili metni Chat Manager'a kaydet
          </Button>
        )}
        <Button key="rename-answer" onPress={() => startRename($, text, 'assistant')}>
          ✎ Başlığı değiştir
        </Button>
      </Box>
    )
  })

  // The side pane: the map, what to come back to, this conversation's contents.
  // Kept quiet on purpose: lists show titles only; a click opens a page
  // with the answer and its connections; rarer actions wait under "Diğer".
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Input, Markdown, Select, Text } = $.ui.resolve(e)
    const v: View = { ...INITIAL_VIEW, ...(await read($, view)) }
    const all = await read($, nodes)
    const hasUndo = await read($, canUndo)
    const sessionId = await $.session.id()
    const byId = new Map(all.map(one => [one.id, one]))
    const later = all
      .filter(one => one.branch === 'open')
      .sort((a, b) => (a.branchAt ?? 0) - (b.branchAt ?? 0))

    const quiet = (key: string, text: string, run: () => unknown) => (
      <Button key={key} plain dimColor label={text} onPress={() => run()} />
    )
    const go = (id: string) => focusNode($, id)
    const edit = (editing: Editing) => setView($, x => ({ ...x, editing }))
    const closeEditor = () => setView($, x => ({ ...x, editing: null }))
    const toggleFold = (id: string) =>
      setExpanded($, ids => (ids.includes(id) ? ids.filter(one => one !== id) : [...ids, id]))
    const fullName = (n: Node) => cut([pathOf(all, n.id), n.title].filter(Boolean).join(' › '), 70)

    // ----- a node's page -----

    const editor = (n: Node) => {
      switch (v.editing) {
        case null:
          return null
        case 'note':
          return (
            <Input
              key={`note:${n.id}`}
              rows={3}
              autoFocus
              placeholder="Not…"
              value={n.note}
              submitLabel="kaydet"
              onSubmit={text => patch($, n.id, { note: text.trim() }).then(closeEditor)}
            />
          )
        case 'title':
          return (
            <Input
              key={`title:${n.id}`}
              autoFocus
              value={n.title}
              submitLabel="kaydet"
              onSubmit={text =>
                (text.trim() ? patch($, n.id, { title: cut(text.trim(), 80) }) : Promise.resolve()).then(closeEditor)
              }
            />
          )
        case 'child':
          return (
            <Input
              key={`child:${n.id}`}
              autoFocus
              placeholder="Alt konunun adı"
              submitLabel="ekle"
              onSubmit={text => addTopic($, text, n.id)}
            />
          )
        case 'move': {
          const below = descendantsOf(all, n.id)

          return (
            <Select
              key={`move:${n.id}`}
              label="Hangi konunun altına?"
              autoFocus
              value={n.parentId ?? ''}
              options={[
                { value: '', label: '— En üst seviye —' },
                ...all
                  .filter(one => one.id !== n.id && !below.has(one.id))
                  .map(one => ({ value: one.id, label: fullName(one) })),
              ]}
              onSelect={value => mutate($, list => moveNode(list, n.id, value || null)).then(closeEditor)}
            />
          )
        }
        case 'link': {
          const others = all.filter(one => one.id !== n.id)

          return (
            <Box flexDirection="column" gap="xs">
              <Select
                key={`link-kind:${n.id}`}
                label="Nasıl bir bağlantı?"
                value={v.linkKind}
                options={LINK_KINDS.map(k => ({ value: k.kind, label: k.label }))}
                onSelect={value => setView($, x => ({ ...x, linkKind: value as LinkKind }))}
              />
              {others.length === 0 ? (
                <Text size="footnote" dimColor>
                  Bağlanacak başka bir kayıt yok.
                </Text>
              ) : (
                <Select
                  key={`link-to:${n.id}`}
                  label="Hangi kayıtla?"
                  autoFocus
                  options={others.map(one => ({ value: one.id, label: fullName(one) }))}
                  onSelect={value => mutate($, list => addLink(list, n.id, value, v.linkKind)).then(closeEditor)}
                />
              )}
              {quiet(`link-cancel:${n.id}`, 'Vazgeç', closeEditor)}
            </Box>
          )
        }
        case 'delete': {
          const kids = childrenOf(all, n.id).length

          return (
            <Box gap="sm" alignItems="center" flexWrap="wrap">
              <Text size="footnote">
                {kids > 0 ? `Silinsin mi? Altındaki ${kids} kayıt bir üste taşınır.` : 'Bu kayıt silinsin mi?'}
              </Text>
              <Button
                key={`confirm-del:${n.id}`}
                variant="primary"
                label="Sil"
                onPress={() => mutate($, list => removeNode(list, n.id)).then(() => backToList($))}
              />
              {quiet(`cancel-del:${n.id}`, 'Vazgeç', closeEditor)}
            </Box>
          )
        }
      }
    }

    // A connection: what it is (in the accent) and where it leads.
    const connection = (key: string, label: string, target: Node, remove?: () => unknown) => (
      <Box key={`conn:${key}`} gap="xs" alignItems="center">
        <Button key={`go:${key}`} plain label={`${label}: ${target.title}`} onPress={() => go(target.id)}>
          <Text size="footnote" color={ACCENT}>
            {label}
          </Text>{' '}
          <Text size="footnote">{target.title}</Text>
        </Button>
        {remove !== undefined && quiet(`unlink:${key}`, '×', remove)}
      </Box>
    )

    const page = (n: Node) => {
      const above = ancestorsOf(all, n.id)
      const kids = childrenOf(all, n.id)
      const relations = relationsOf(all, n.id)
      const parent = n.parentId === null ? undefined : byId.get(n.parentId)
      const meta = [
        isTopic(n) ? 'Konu' : dateOf(n.createdAt),
        n.sessionId === sessionId ? 'bu sohbet' : n.project,
      ].filter(Boolean)

      return (
        <Box flexDirection="column" gap="md">
          <Box justifyContent="space-between" alignItems="center">
            {quiet('back', '← Harita', () => backToList($))}
            <Button
              key={`star:${n.id}`}
              plain
              dimColor={!n.isStarred}
              label={n.isStarred ? '★' : '☆'}
              onPress={() => patch($, n.id, { isStarred: !n.isStarred })}
            />
          </Box>

          <Box flexDirection="column" gap="xs">
            {above.length > 0 && (
              <Box gap="xs" flexWrap="wrap" alignItems="center">
                {above.map((a, i) => (
                  <Box key={`crumb-box:${a.id}`} gap="xs" alignItems="center">
                    {i > 0 && <Text dimColor>›</Text>}
                    {quiet(`crumb:${a.id}`, a.title, () => go(a.id))}
                  </Box>
                ))}
              </Box>
            )}
            <Text size="heading" weight="semibold">
              {n.title}
            </Text>
            <Text size="caption" dimColor>
              {meta.join(' · ')}
              {n.branch === 'open' ? ' · ' : ''}
              {n.branch === 'open' && <Text color={ACCENT}>↩ sonra dönülecek</Text>}
            </Text>
          </Box>

          {n.question && (
            <Text size="footnote" italic dimColor maxLines={4}>
              Soru: {clean(n.question)}
            </Text>
          )}
          {n.text ? (
            <Markdown key={`md:${n.id}`} text={n.text} />
          ) : (
            <Text size="footnote" dimColor>
              Bu bir konu başlığı. Kayıtları “Diğer › Taşı” ile buraya getirebilir, altına yeni konu açabilirsin.
            </Text>
          )}
          {n.note && (
            <Text size="footnote" italic color={ACCENT}>
              ✎ {n.note}
            </Text>
          )}

          <Box flexDirection="column" gap="xs">
            <Text size="caption" weight="semibold" dimColor>
              BAĞLANTILAR
            </Text>
            {parent === undefined && kids.length === 0 && relations.length === 0 && (
              <Text size="footnote" dimColor>
                Henüz bağlantı yok. “↔ Bağla” ile bu kaydı başka bir kayıtla ilişkilendir.
              </Text>
            )}
            {parent !== undefined && connection(`up:${n.id}`, '↑ Üst konu', parent)}
            {kids.map(kid => connection(`kid:${n.id}:${kid.id}`, '↳ Alt', kid))}
            {relations.map(rel =>
              connection(
                `rel:${n.id}:${rel.node.id}:${rel.kind}:${rel.isOutgoing}`,
                relationLabel(rel.kind, rel.isOutgoing),
                rel.node,
                () => mutate($, list => removeLink(list, n.id, rel.node.id, rel.kind)),
              ),
            )}
          </Box>

          {editor(n)}

          <Box gap="md" alignItems="center" flexWrap="wrap">
            <Button key={`link-btn:${n.id}`} label="↔ Bağla" onPress={() => edit('link')} />
            {n.branch === 'open' ? (
              <Button key={`branch-done:${n.id}`} label="✓ Döndüm" onPress={() => setBranch($, n.id, 'done')} />
            ) : (
              <Button key={`branch-open:${n.id}`} label="↩ Sonra döneceğim" onPress={() => setBranch($, n.id, 'open')} />
            )}
            {quiet(`more:${n.id}`, v.isMore ? 'Diğer ▴' : 'Diğer ▾', () =>
              setView($, x => ({ ...x, isMore: !x.isMore })),
            )}
          </Box>
          {v.isMore && (
            <Box gap="sm" flexWrap="wrap">
              {quiet(`child-btn:${n.id}`, '+ Alt konu', () => edit('child'))}
              {quiet(`mv:${n.id}`, 'Taşı', () => edit('move'))}
              {quiet(`up-btn:${n.id}`, '↑ Yukarı', () => mutate($, list => shiftNode(list, n.id, -1)))}
              {quiet(`down-btn:${n.id}`, '↓ Aşağı', () => mutate($, list => shiftNode(list, n.id, 1)))}
              {n.text && quiet(`ins:${n.id}`, 'Sohbete ekle', () => insertIntoPrompt($, n))}
              <Button key={`copy:${n.id}`} plain dimColor label="Kopyala" onPress={press => copy($, n, press.surface)} />
              {quiet(`notebtn:${n.id}`, n.note ? 'Notu düzenle' : 'Not ekle', () => edit('note'))}
              {quiet(`ren:${n.id}`, 'Adlandır', () => edit('title'))}
              {quiet(`del:${n.id}`, 'Sil', () => edit('delete'))}
            </Box>
          )}
        </Box>
      )
    }

    // ----- the list: titles only -----

    const row = (n: Node, showPath: boolean) => {
      const kids = childrenOf(all, n.id)
      const links = relationsOf(all, n.id).length

      return (
        <Box gap="xs" alignItems="center" paddingX="xs" paddingY="xs" hover={{ backgroundColor: ROW_HOVER }}>
          {kids.length > 0 && !showPath ? (
            <Button
              key={`fold:${n.id}`}
              plain
              dimColor
              label={v.expanded.includes(n.id) ? '▾' : '▸'}
              onPress={() => toggleFold(n.id)}
            />
          ) : (
            <Text dimColor>·</Text>
          )}
          <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
            <Button key={`open:${n.id}`} plain label={n.title} onPress={() => go(n.id)}>
              <Text weight={isTopic(n) ? 'semibold' : 'regular'} maxLines={1}>
                {n.title}
              </Text>
            </Button>
            {showPath && pathOf(all, n.id) && (
              <Text size="caption" dimColor maxLines={1}>
                {pathOf(all, n.id)}
              </Text>
            )}
          </Box>
          <Box gap="xs" alignItems="center" flexShrink={0}>
            {links > 0 && (
              <Text size="caption" dimColor>
                ↔ {links}
              </Text>
            )}
            {n.branch === 'open' && (
              <Text size="caption" color={ACCENT}>
                ↩
              </Text>
            )}
            {n.isStarred && <Text color={ACCENT}>★</Text>}
          </Box>
        </Box>
      )
    }

    const tree = (n: Node, trail: ReadonlySet<string>): RenderElement => {
      const kids = childrenOf(all, n.id).filter(one => !trail.has(one.id))
      const next = new Set([...trail, n.id])

      return (
        <Box key={`node:${n.id}`} flexDirection="column">
          {row(n, false)}
          {kids.length > 0 && v.expanded.includes(n.id) && (
            <Box flexDirection="column" paddingLeft="md">
              {kids.map(kid => tree(kid, next))}
            </Box>
          )}
        </Box>
      )
    }

    const mapTab = () => {
      const open = v.openId === null ? undefined : byId.get(v.openId)
      if (open !== undefined) {
        return page(open)
      }
      const hits = v.query.trim() ? all.filter(one => matches(all, one, v.query)) : []

      return (
        <Box flexDirection="column" gap="sm">
          <Box gap="sm" alignItems="center">
            <Box flexGrow={1} flexShrink={1} minWidth={0}>
              <Input
                key="search"
                placeholder="Ara…"
                value={v.query}
                submitLabel="ara"
                onInput={text => setView($, x => ({ ...x, query: text }))}
                onSubmit={text => setView($, x => ({ ...x, query: text }))}
              />
            </Box>
            {!v.isAddingTopic && quiet('add-topic', '+ Konu', () => setView($, x => ({ ...x, isAddingTopic: true })))}
          </Box>
          {v.isAddingTopic && (
            <Input
              key="new-topic"
              autoFocus
              placeholder="Yeni konunun adı"
              submitLabel="ekle"
              onSubmit={text => addTopic($, text, null)}
            />
          )}

          {all.length === 0 && (
            <Text dimColor size="footnote">
              Harita boş. Önemli bir cevaba sağ tıklayıp “Chat Manager'a kaydet”i seç ya da İçindekiler'de ☆'a bas.
            </Text>
          )}
          {v.query.trim() !== '' ? (
            hits.length === 0 ? (
              <Text dimColor size="footnote">
                Eşleşen bir şey yok.
              </Text>
            ) : (
              <Box flexDirection="column">
                {hits.map(n => (
                  <Box key={`node:${n.id}`} flexDirection="column">
                    {row(n, true)}
                  </Box>
                ))}
              </Box>
            )
          ) : (
            <Box flexDirection="column">{childrenOf(all, null).map(n => tree(n, new Set()))}</Box>
          )}
        </Box>
      )
    }

    // ----- what to come back to -----

    const laterTab = () => {
      const done = all.filter(one => one.branch === 'done').length

      return (
        <Box flexDirection="column" gap="sm">
          <Text size="footnote" dimColor>
            Konu ikiye ayrıldığında bir tarafı burada bekletirsin. “Geri dön”, kaldığın yeri Claude'a hatırlatan bir
            mesajı yazı kutusuna ekler.
          </Text>
          {later.length === 0 && (
            <Text size="footnote" dimColor>
              Şimdilik dönülecek bir konu yok. Bir cevaba sağ tıklayıp “↩ Sonra döneceğim”i seç.
            </Text>
          )}
          {later.map(n => (
            <Box
              key={`later:${n.id}`}
              flexDirection="column"
              gap="xs"
              paddingX="xs"
              paddingY="sm"
              hover={{ backgroundColor: ROW_HOVER }}
            >
              <Button key={`later-open:${n.id}`} plain label={n.title} onPress={() => go(n.id)}>
                <Text weight="semibold" maxLines={2}>
                  {n.title}
                </Text>
              </Button>
              {(n.question || n.text) && (
                <Text size="footnote" dimColor maxLines={2}>
                  {previewOf(n.question || n.text)}
                </Text>
              )}
              <Box gap="md" alignItems="center">
                <Button key={`resume:${n.id}`} variant="primary" label="↩ Geri dön" onPress={() => resumeBranch($, n)} />
                {quiet(`done:${n.id}`, '✓ Döndüm', () => setBranch($, n.id, 'done'))}
              </Box>
            </Box>
          ))}
          {done > 0 && (
            <Text size="caption" dimColor>
              {done} konuya dönüldü.
            </Text>
          )}
        </Box>
      )
    }

    // ----- this conversation's questions -----

    const tocTab = async () => {
      const questions = await questionsOf($)
      const titles = await read($, tocTitles)
      const savedBy = new Map(all.filter(one => !isTopic(one)).map(one => [textKey(one.text), one]))

      return (
        <Box flexDirection="column">
          <Box paddingBottom="sm">
            <Text size="footnote" dimColor>
              Bu sohbetteki sorular. Önemli olanı ☆ ile yıldızla, haritaya eklenir. Soruya tıklayınca cevabı açılır.
            </Text>
          </Box>
          {questions.length === 0 && (
            <Text size="footnote" dimColor>
              Bu sohbette henüz soru yok.
            </Text>
          )}
          {questions.map(q => {
            const saved = q.answer ? savedBy.get(textKey(q.answer)) : undefined
            const isOpen = v.tocOpen === q.number
            const isStarred = saved?.isStarred === true
            const given = titles[tocKey(sessionId, q.number)]
            const isRenaming = v.tocEditing === q.number

            return (
              <Box
                key={`q:${q.number}`}
                flexDirection="column"
                gap="xs"
                paddingX="xs"
                paddingY="xs"
                hover={{ backgroundColor: ROW_HOVER }}
              >
                <Box gap="xs" alignItems="flex-start">
                  <Text dimColor>{q.number}.</Text>
                  <Box flexGrow={1} flexShrink={1} minWidth={0}>
                    {isRenaming ? (
                      <Input
                        key={`q-title:${q.number}`}
                        autoFocus
                        placeholder="Başlık (boş bırakırsan soru görünür)"
                        value={given ?? ''}
                        submitLabel="kaydet"
                        onSubmit={text => renameQuestion($, q, text)}
                      />
                    ) : (
                      <Button
                        key={`q-open:${q.number}`}
                        plain
                        label={given ?? titleOf(q.question)}
                        onPress={() => setView($, x => ({ ...x, tocOpen: isOpen ? null : q.number }))}
                      >
                        <Text weight={given ? 'semibold' : 'regular'} maxLines={isOpen ? undefined : 2}>
                          {given ?? clean(q.question)}
                        </Text>
                      </Button>
                    )}
                  </Box>
                  <Box gap="xs" flexShrink={0} alignItems="center">
                    <Box display={isRenaming ? 'flex' : 'none'} hover={isRenaming ? undefined : { display: 'flex' }}>
                      {isRenaming
                        ? quiet(`q-rename-cancel:${q.number}`, 'Vazgeç', () => setView($, x => ({ ...x, tocEditing: null })))
                        : quiet(`q-rename:${q.number}`, '✎', () =>
                            setView($, x => ({ ...x, tocEditing: q.number })),
                          )}
                    </Box>
                    {q.answer && (
                      <Button
                        key={`q-star:${q.number}`}
                        plain
                        dimColor={!isStarred}
                        label={isStarred ? '★' : '☆'}
                        onPress={() => toggleStar($, q)}
                      />
                    )}
                  </Box>
                </Box>
                {isOpen && given !== undefined && (
                  <Box paddingLeft="md">
                    <Text size="footnote" italic dimColor>
                      Soru: {clean(q.question)}
                    </Text>
                  </Box>
                )}
                {isOpen && (
                  <Box flexDirection="column" gap="xs" paddingLeft="md">
                    {q.answer ? (
                      <Markdown key={`q-md:${q.number}`} text={q.answer} />
                    ) : (
                      <Text size="footnote" dimColor>
                        Henüz cevap yok.
                      </Text>
                    )}
                    {q.answer && (
                      <Box gap="md">
                        {saved !== undefined && quiet(`q-show:${q.number}`, 'Haritada aç', () => go(saved.id))}
                        {saved?.branch !== 'open' &&
                          quiet(`q-later:${q.number}`, '↩ Sonra döneceğim', () =>
                            saveAnswer($, { text: q.answer, question: q.question, requestId: null, isBranch: true }).then(
                              s => $.ui.toast(savedText(s, true)),
                            ),
                          )}
                      </Box>
                    )}
                  </Box>
                )}
              </Box>
            )
          })}
        </Box>
      )
    }

    // ----- the frame -----

    const tabButton = (tab: Tab, text: string, count?: number) => {
      const isActive = v.tab === tab

      return (
        <Button
          key={`tab:${tab}`}
          plain
          dimColor={!isActive}
          onPress={() => setView($, x => ({ ...x, tab, editing: null }))}
        >
          <Text color={isActive ? ACCENT : undefined} weight={isActive ? 'semibold' : 'regular'}>
            {text}
          </Text>
          {count !== undefined && count > 0 ? <Text dimColor> {count}</Text> : null}
        </Button>
      )
    }

    return (
      <Box flexDirection="column" gap="md" paddingX="sm" paddingY="sm">
        <Box justifyContent="space-between" alignItems="center">
          <Text size="heading" weight="semibold">
            Chat Manager
          </Text>
          <Box gap="sm" alignItems="center">
            {v.isThinking ? (
              <Text size="footnote" color={ACCENT}>
                Claude düzenliyor…
              </Text>
            ) : (
              <Button key="organize" plain label="✨ Düzenle" onPress={() => organize($)} />
            )}
            {hasUndo && !v.isThinking && quiet('undo', 'Geri al', () => undoOrganize($))}
            {quiet('export', 'Dışa aktar', () => exportMarkdown($))}
            {quiet('close', '✕', () => closePane($))}
          </Box>
        </Box>

        <Box gap="lg" alignItems="center">
          {tabButton('toc', 'İçindekiler')}
          {tabButton('branches', 'Sonra dön', later.length)}
          {tabButton('map', 'Harita')}
        </Box>

        {v.tab === 'map' ? mapTab() : v.tab === 'branches' ? laterTab() : await tocTab()}
      </Box>
    )
  })
}
