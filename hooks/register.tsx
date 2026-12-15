import { atom, read, update } from 'claude-code'
import type { EngineInterface as Engine, Register, RenderElement } from 'claude-code'

import type { Editing, LinkKind, Node, Tab, View } from '../types'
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
  toMarkdown,
  tocOf,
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
  tab: 'map',
  query: '',
  openId: null,
  collapsed: [],
  editing: null,
  linkKind: 'ilgili',
  isAddingTopic: false,
  tocOpen: null,
  isThinking: false,
}
const view = atom({ plugin: 'chat-manager', key: 'view' } as const, INITIAL_VIEW, {
  shape: 'view-4',
})
const canUndo = atom({ plugin: 'chat-manager', key: 'canUndo' } as const, false, {
  shape: 'undo-1',
})

// ---------- engine calls (top-level, as the validator requires) ----------

// Pull the shared (all sessions) map into this session's state.
async function sync($: Engine) {
  const list = asNodes(await $.store.get('bookmarks'))
  const undo = await $.store.get('undo')
  await update($, nodes, () => list)
  await update($, canUndo, () => Array.isArray(undo))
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
async function questionsOf($: Engine) {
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
    return `⑂ Açık dal: ${saved.node.title}`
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
    await setView($, v => ({
      ...v,
      isAddingTopic: false,
      editing: null,
      collapsed: v.collapsed.filter(id => id !== parentId),
    }))
  } else {
    await setView($, v => ({ ...v, isAddingTopic: false, editing: null }))
  }
}

async function patch($: Engine, id: string, change: Partial<Node>) {
  await mutate($, list => list.map(one => (one.id === id ? { ...one, ...change } : one)))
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
    editing: null,
    collapsed: v.collapsed.filter(one => !above.has(one)),
  }))
  // Only a nicety: the node is open whether or not the pane moves.
  await $.ui.scroll({ to: { key: `node:${id}` }, in: PANE, block: 'start' }).catch(() => undefined)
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
  const result = await $.prompt.fill({ text: lines.join('\n'), mode: 'replace' })
  $.ui.toast(result.isFilled ? 'Dal yazı kutusuna hazırlandı; göndermen yeterli.' : 'Yazı kutusuna yazılamadı.')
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

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'kaydet',
      description: "Son Claude cevabını Chat Manager'a kaydet (isteğe bağlı: başlık)",
    })
    await $.command.register({
      name: 'dal',
      description: 'Son cevabı açık dal olarak kaydet: sonra dönülecek konu (isteğe bağlı: başlık)',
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

  for (const command of ['kaydet', 'dal'] as const) {
    on('command.run', { command }, async ($, e) => {
      const last = await lastAnswer($, seen)
      if (last === undefined) {
        return { text: 'Kaydedilecek bir Claude cevabı bulunamadı.' }
      }
      const isBranch = command === 'dal'
      const saved = await saveAnswer($, {
        text: last.answer,
        title: e.args,
        question: last.question,
        requestId: last.requestId,
        isBranch,
      })

      return { text: savedText(saved, isBranch) }
    })
  }

  on('command.run', { command: 'chat-manager' }, async $ => {
    const isOpen = await togglePane($)

    return { text: isOpen ? 'Chat Manager açıldı.' : 'Chat Manager kapandı.' }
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
          ⑂ Dal olarak kaydet (sonra döneceğim)
        </Button>
        {selected !== undefined && selected.length > 0 && (
          <Button key="save-selection" onPress={() => save(true, false)}>
            ☆ Seçili metni Chat Manager'a kaydet
          </Button>
        )}
      </Box>
    )
  })

  // The side pane: the map, the open branches, this conversation's contents.
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Input, Markdown, Select, Text } = $.ui.resolve(e)
    const v: View = { ...INITIAL_VIEW, ...(await read($, view)) }
    const all = await read($, nodes)
    const hasUndo = await read($, canUndo)
    const sessionId = await $.session.id()
    const byId = new Map(all.map(one => [one.id, one]))
    const openBranches = all
      .filter(one => one.branch === 'open')
      .sort((a, b) => (a.branchAt ?? 0) - (b.branchAt ?? 0))

    const action = (key: string, text: string, run: () => unknown) => (
      <Button key={key} plain dimColor label={text} onPress={() => run()} />
    )
    const edit = (id: string, editing: Editing) => setView($, x => ({ ...x, openId: id, editing }))
    const closeEditor = () => setView($, x => ({ ...x, editing: null }))
    const toggleOpen = async (id: string) => {
      const isOpening = v.openId !== id
      await setView($, x => ({ ...x, openId: isOpening ? id : null, editing: null }))
      if (isOpening) {
        await $.ui.scroll({ to: { key: `node:${id}` }, in: PANE, block: 'start' }).catch(() => undefined)
      }
    }
    const toggleFold = (id: string) =>
      setView($, x => ({
        ...x,
        collapsed: x.collapsed.includes(id) ? x.collapsed.filter(one => one !== id) : [...x.collapsed, id],
      }))

    // ----- the editors under an open node -----

    const editor = (n: Node) => {
      if (v.openId !== n.id || v.editing === null) {
        return null
      }
      if (v.editing === 'note') {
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
      }
      if (v.editing === 'title') {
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
      }
      if (v.editing === 'child') {
        return (
          <Input
            key={`child:${n.id}`}
            autoFocus
            placeholder="Alt konunun adı"
            submitLabel="ekle"
            onSubmit={text => addTopic($, text, n.id)}
          />
        )
      }
      if (v.editing === 'move') {
        const below = descendantsOf(all, n.id)
        const options = all
          .filter(one => one.id !== n.id && !below.has(one.id))
          .map(one => ({ value: one.id, label: cut([pathOf(all, one.id), one.title].filter(Boolean).join(' › '), 70) }))

        return (
          <Select
            key={`move:${n.id}`}
            label="Neyin altına?"
            autoFocus
            value={n.parentId ?? ''}
            options={[{ value: '', label: '— En üst seviye —' }, ...options]}
            onSelect={value =>
              mutate($, list => moveNode(list, n.id, value || null))
                .then(() => (value ? setView($, x => ({ ...x, collapsed: x.collapsed.filter(one => one !== value) })) : undefined))
                .then(closeEditor)
            }
          />
        )
      }
      if (v.editing === 'link') {
        const options = all
          .filter(one => one.id !== n.id)
          .map(one => ({ value: one.id, label: cut([pathOf(all, one.id), one.title].filter(Boolean).join(' › '), 70) }))

        return (
          <Box flexDirection="column" gap="xs">
            <Select
              key={`link-kind:${n.id}`}
              label="İlişki"
              value={v.linkKind}
              options={LINK_KINDS.map(k => ({ value: k.kind, label: k.label }))}
              onSelect={value => setView($, x => ({ ...x, linkKind: value as LinkKind }))}
            />
            {options.length === 0 ? (
              <Text size="footnote" dimColor>
                İlişkilendirecek başka bir düğüm yok.
              </Text>
            ) : (
              <Select
                key={`link-to:${n.id}`}
                label="Hangisiyle?"
                autoFocus
                options={options}
                onSelect={value => mutate($, list => addLink(list, n.id, value, v.linkKind)).then(closeEditor)}
              />
            )}
          </Box>
        )
      }

      const kids = childrenOf(all, n.id).length

      return (
        <Box gap="sm" alignItems="center" flexWrap="wrap">
          <Text size="footnote">
            {kids > 0 ? `Silinsin mi? ${kids} alt düğümü bir üste taşınır.` : 'Bu düğüm silinsin mi?'}
          </Text>
          <Button
            key={`confirm-del:${n.id}`}
            variant="primary"
            label="Sil"
            onPress={() =>
              mutate($, list => removeNode(list, n.id)).then(() => setView($, x => ({ ...x, openId: null, editing: null })))
            }
          />
          <Button key={`cancel-del:${n.id}`} plain dimColor label="Vazgeç" onPress={closeEditor} />
        </Box>
      )
    }

    // ----- one node: its row, and when open its answer and relations -----

    const nodeBody = (n: Node, showPath: boolean) => {
      const isOpen = v.openId === n.id
      const kids = childrenOf(all, n.id)
      const isFolded = v.collapsed.includes(n.id)
      const relations = relationsOf(all, n.id)
      const parent = n.parentId === null ? undefined : byId.get(n.parentId)
      const isHere = n.sessionId === sessionId
      const meta = [
        isTopic(n) ? 'Konu' : dateOf(n.createdAt),
        isHere ? 'bu oturum' : n.project,
        kids.length > 0 ? `${kids.length} alt` : '',
      ].filter(Boolean)

      return (
        <Box flexDirection="column" gap="xs" paddingX="xs" paddingY="xs" hover={{ backgroundColor: ROW_HOVER }}>
          <Box justifyContent="space-between" alignItems="flex-start" gap="sm">
            <Box gap="xs" alignItems="flex-start" flexGrow={1} flexShrink={1} minWidth={0}>
              {kids.length > 0 && !showPath ? (
                <Button key={`fold:${n.id}`} plain dimColor label={isFolded ? '▸' : '▾'} onPress={() => toggleFold(n.id)} />
              ) : (
                <Text dimColor>{isTopic(n) ? '◦' : '•'}</Text>
              )}
              <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
                <Button key={`open:${n.id}`} plain label={n.title} onPress={() => toggleOpen(n.id)}>
                  <Text weight={isTopic(n) ? 'bold' : 'semibold'} maxLines={isOpen ? undefined : 1}>
                    {n.title}
                  </Text>
                </Button>
                {showPath && pathOf(all, n.id) && (
                  <Text size="caption" dimColor maxLines={1}>
                    {pathOf(all, n.id)}
                  </Text>
                )}
              </Box>
            </Box>
            <Box gap="xs" alignItems="center" flexShrink={0}>
              {relations.length > 0 && (
                <Text size="caption" dimColor>
                  ↔{relations.length}
                </Text>
              )}
              {n.branch === 'open' && (
                <Text size="caption" color={ACCENT}>
                  ⑂
                </Text>
              )}
              <Button
                key={`star:${n.id}`}
                plain
                dimColor={!n.isStarred}
                label={n.isStarred ? '★' : '☆'}
                onPress={() => patch($, n.id, { isStarred: !n.isStarred })}
              />
            </Box>
          </Box>

          {isOpen && (
            <Box flexDirection="column" gap="xs">
              <Text size="caption" dimColor>
                {meta.join(' · ')}
              </Text>
              {parent !== undefined && (
                <Button key={`up:${n.id}`} plain dimColor label={`↑ Üst konu: ${parent.title}`} onPress={() => focusNode($, parent.id)} />
              )}
              {n.question && (
                <Text size="footnote" italic dimColor maxLines={4}>
                  Soru: {clean(n.question)}
                </Text>
              )}
              {n.text ? (
                <Markdown key={`md:${n.id}`} text={n.text} />
              ) : (
                <Text size="footnote" dimColor>
                  Bu bir konu başlığı: altına alt konular ekleyebilir, kayıtları buraya taşıyabilirsin.
                </Text>
              )}
              {relations.length > 0 && (
                <Box flexDirection="column">
                  <Text size="caption" weight="semibold">
                    İlişkiler
                  </Text>
                  {relations.map(rel => (
                    <Box key={`rel:${n.id}:${rel.node.id}:${rel.kind}:${rel.isOutgoing}`} gap="xs" alignItems="center">
                      <Button
                        key={`go-rel:${n.id}:${rel.node.id}:${rel.kind}:${rel.isOutgoing}`}
                        plain
                        label={`${relationLabel(rel.kind, rel.isOutgoing)}: ${rel.node.title}`}
                        onPress={() => focusNode($, rel.node.id)}
                      >
                        <Text size="footnote" color={ACCENT}>
                          {relationLabel(rel.kind, rel.isOutgoing)}
                        </Text>{' '}
                        <Text size="footnote">{rel.node.title}</Text>
                      </Button>
                      <Button
                        key={`unlink:${n.id}:${rel.node.id}:${rel.kind}:${rel.isOutgoing}`}
                        plain
                        dimColor
                        label="×"
                        onPress={() => mutate($, list => removeLink(list, n.id, rel.node.id, rel.kind))}
                      />
                    </Box>
                  ))}
                </Box>
              )}
            </Box>
          )}
          {!isOpen && n.text && (
            <Button key={`more:${n.id}`} plain label="Tamamını göster" onPress={() => toggleOpen(n.id)}>
              <Text size="footnote" dimColor maxLines={1}>
                {previewOf(n.text)}
              </Text>
            </Button>
          )}
          {n.note.length > 0 && (
            <Text size="footnote" italic color={ACCENT}>
              ✎ {n.note}
            </Text>
          )}
          {editor(n)}
          <Box
            gap="sm"
            flexWrap="wrap"
            display={isOpen ? 'flex' : 'none'}
            hover={isOpen ? undefined : { display: 'flex' }}
          >
            {action(`child-btn:${n.id}`, '+ Alt konu', () => edit(n.id, 'child'))}
            {action(`link-btn:${n.id}`, '↔ İlişkilendir', () => edit(n.id, 'link'))}
            {n.branch === 'open'
              ? action(`branch-done:${n.id}`, '✓ Dalı kapat', () => setBranch($, n.id, 'done'))
              : action(`branch-open:${n.id}`, '⑂ Dal aç', () => setBranch($, n.id, 'open'))}
            {action(`up-btn:${n.id}`, '↑', () => mutate($, list => shiftNode(list, n.id, -1)))}
            {action(`down-btn:${n.id}`, '↓', () => mutate($, list => shiftNode(list, n.id, 1)))}
            {action(`mv:${n.id}`, 'Taşı', () => edit(n.id, 'move'))}
            {n.text && action(`ins:${n.id}`, 'Sohbete ekle', () => insertIntoPrompt($, n))}
            <Button key={`copy:${n.id}`} plain dimColor label="Kopyala" onPress={press => copy($, n, press.surface)} />
            {action(`notebtn:${n.id}`, n.note ? 'Notu düzenle' : 'Not', () => edit(n.id, 'note'))}
            {action(`ren:${n.id}`, 'Adlandır', () => edit(n.id, 'title'))}
            {action(`del:${n.id}`, 'Sil', () => edit(n.id, 'delete'))}
          </Box>
        </Box>
      )
    }

    // The tree: a node, then (unless folded) its children, indented.
    const branchOf = (n: Node, depth: number, trail: ReadonlySet<string>): RenderElement => {
      const kids = childrenOf(all, n.id).filter(one => !trail.has(one.id))
      const next = new Set([...trail, n.id])

      return (
        <Box key={`node:${n.id}`} flexDirection="column">
          {nodeBody(n, false)}
          {kids.length > 0 && !v.collapsed.includes(n.id) && (
            <Box flexDirection="column" paddingLeft="md">
              {kids.map(kid => branchOf(kid, depth + 1, next))}
            </Box>
          )}
        </Box>
      )
    }

    // ----- the tabs -----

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
          {count !== undefined && count > 0 ? (
            <Text dimColor>
              {' '}
              {count}
            </Text>
          ) : null}
        </Button>
      )
    }

    const mapTab = () => {
      const hits = v.query.trim() ? all.filter(one => matches(all, one, v.query)) : []

      return (
        <Box flexDirection="column" gap="sm">
          <Input
            key="search"
            placeholder="Haritada ara: başlık, metin, soru, not…"
            value={v.query}
            submitLabel="ara"
            onInput={text => setView($, x => ({ ...x, query: text }))}
            onSubmit={text => setView($, x => ({ ...x, query: text }))}
          />
          <Box gap="sm" alignItems="center" flexWrap="wrap">
            {v.isAddingTopic ? (
              <Input
                key="new-topic"
                autoFocus
                placeholder="Yeni konunun adı"
                submitLabel="ekle"
                onSubmit={text => addTopic($, text, null)}
              />
            ) : (
              <Button
                key="add-topic"
                plain
                dimColor
                label="+ Konu"
                onPress={() => setView($, x => ({ ...x, isAddingTopic: true }))}
              />
            )}
            {all.some(one => childrenOf(all, one.id).length > 0) && (
              <Button
                key="fold-all"
                plain
                dimColor
                label={v.collapsed.length > 0 ? 'Hepsini aç' : 'Hepsini kapat'}
                onPress={() =>
                  setView($, x => ({
                    ...x,
                    collapsed:
                      x.collapsed.length > 0
                        ? []
                        : all.filter(one => childrenOf(all, one.id).length > 0).map(one => one.id),
                  }))
                }
              />
            )}
          </Box>

          {all.length === 0 && (
            <Text dimColor size="footnote">
              Harita boş. Bir Claude cevabına sağ tıklayıp “Chat Manager'a kaydet”i seç, /kaydet yaz ya da
              İçindekiler'den bir soruyu ☆ ile ekle. “✨ Düzenle” ile Claude'dan haritayı kurmasını iste.
            </Text>
          )}
          {v.query.trim() !== '' ? (
            hits.length === 0 ? (
              <Text dimColor size="footnote">
                Aramayla eşleşen bir şey yok.
              </Text>
            ) : (
              <Box flexDirection="column" gap="xs">
                {hits.map(n => (
                  <Box key={`node:${n.id}`} flexDirection="column">
                    {nodeBody(n, true)}
                  </Box>
                ))}
              </Box>
            )
          ) : (
            <Box flexDirection="column" gap="xs">
              {childrenOf(all, null).map(n => branchOf(n, 0, new Set()))}
            </Box>
          )}
        </Box>
      )
    }

    const branchesTab = () => {
      const closed = all.filter(one => one.branch === 'done').length

      return (
        <Box flexDirection="column" gap="sm">
          <Text size="footnote" dimColor>
            Ayrılıp sonra dönmek istediğin konular. “Geri dön”, kaldığın yeri Claude'a hatırlatan bir mesajı yazı
            kutusuna hazırlar.
          </Text>
          {openBranches.length === 0 && (
            <Text size="footnote" dimColor>
              Açık dal yok. Bir cevaba sağ tıklayıp “⑂ Dal olarak kaydet”i seç, /dal yaz ya da haritada bir düğümde
              “⑂ Dal aç”a bas.
            </Text>
          )}
          {openBranches.map(n => (
            <Box
              key={`branch:${n.id}`}
              flexDirection="column"
              gap="xs"
              paddingX="xs"
              paddingY="xs"
              hover={{ backgroundColor: ROW_HOVER }}
            >
              <Box gap="xs" alignItems="flex-start">
                <Text color={ACCENT}>⑂</Text>
                <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
                  <Text weight="semibold" maxLines={2}>
                    {n.title}
                  </Text>
                  <Text size="caption" dimColor maxLines={1}>
                    {[pathOf(all, n.id), n.branchAt ? `açıldı ${dateOf(n.branchAt)}` : ''].filter(Boolean).join(' · ')}
                  </Text>
                </Box>
              </Box>
              {(n.question || n.text) && (
                <Text size="footnote" dimColor maxLines={2}>
                  {previewOf(n.question || n.text)}
                </Text>
              )}
              <Box gap="sm" flexWrap="wrap">
                <Button key={`resume:${n.id}`} variant="primary" label="↩ Geri dön" onPress={() => resumeBranch($, n)} />
                {action(`show:${n.id}`, 'Haritada göster', () => focusNode($, n.id))}
                {action(`done:${n.id}`, '✓ Tamamlandı', () => setBranch($, n.id, 'done'))}
              </Box>
            </Box>
          ))}
          {closed > 0 && (
            <Text size="caption" dimColor>
              {closed} dal tamamlandı.
            </Text>
          )}
        </Box>
      )
    }

    const tocTab = async () => {
      const questions = await questionsOf($)
      const savedKeys = new Map(all.filter(one => one.text).map(one => [textKey(one.text), one]))

      return (
        <Box flexDirection="column" gap="xs">
          <Text size="footnote" dimColor>
            Bu sohbette sorduğun sorular. ☆ cevabıyla birlikte haritaya ekler, ⑂ açık dal olarak ekler.
          </Text>
          {questions.length === 0 && (
            <Text size="footnote" dimColor>
              Bu sohbette henüz soru yok.
            </Text>
          )}
          {questions.map(q => {
            const saved = q.answer ? savedKeys.get(textKey(q.answer)) : undefined
            const isOpen = v.tocOpen === q.number

            return (
              <Box
                key={`q:${q.number}`}
                flexDirection="column"
                gap="xs"
                paddingX="xs"
                paddingY="xs"
                hover={{ backgroundColor: ROW_HOVER }}
              >
                <Box justifyContent="space-between" alignItems="flex-start" gap="sm">
                  <Box gap="xs" flexGrow={1} flexShrink={1} minWidth={0}>
                    <Text dimColor>{q.number}.</Text>
                    <Button
                      key={`q-open:${q.number}`}
                      plain
                      label={titleOf(q.question)}
                      onPress={() => setView($, x => ({ ...x, tocOpen: isOpen ? null : q.number }))}
                    >
                      <Text maxLines={isOpen ? undefined : 2}>{clean(q.question)}</Text>
                    </Button>
                  </Box>
                  <Box gap="xs" flexShrink={0}>
                    {saved !== undefined ? (
                      <Button key={`q-show:${q.number}`} plain label="★" onPress={() => focusNode($, saved.id)} />
                    ) : (
                      q.answer && (
                        <Button
                          key={`q-save:${q.number}`}
                          plain
                          dimColor
                          label="☆"
                          onPress={() =>
                            saveAnswer($, { text: q.answer, question: q.question, requestId: null }).then(s =>
                              $.ui.toast(savedText(s, false)),
                            )
                          }
                        />
                      )
                    )}
                    {q.answer && saved?.branch !== 'open' && (
                      <Button
                        key={`q-branch:${q.number}`}
                        plain
                        dimColor
                        label="⑂"
                        onPress={() =>
                          saveAnswer($, { text: q.answer, question: q.question, requestId: null, isBranch: true }).then(
                            s => $.ui.toast(savedText(s, true)),
                          )
                        }
                      />
                    )}
                  </Box>
                </Box>
                {isOpen &&
                  (q.answer ? (
                    <Markdown key={`q-md:${q.number}`} text={q.answer} />
                  ) : (
                    <Text size="footnote" dimColor>
                      Henüz cevap yok.
                    </Text>
                  ))}
              </Box>
            )
          })}
        </Box>
      )
    }

    return (
      <Box flexDirection="column" gap="md" paddingX="sm" paddingY="sm">
        <Box justifyContent="space-between" alignItems="center">
          <Box flexDirection="column">
            <Text size="heading" weight="semibold">
              Chat Manager
            </Text>
            <Text size="caption" dimColor>
              {all.length} düğüm · {all.reduce((sum, one) => sum + one.links.length, 0)} ilişki ·{' '}
              {openBranches.length} açık dal
            </Text>
          </Box>
          <Box gap="sm" alignItems="center">
            {v.isThinking ? (
              <Text size="footnote" color={ACCENT}>
                Claude düzenliyor…
              </Text>
            ) : (
              <Button key="organize" plain label="✨ Düzenle" onPress={() => organize($)} />
            )}
            {hasUndo && !v.isThinking && action('undo', 'Geri al', () => undoOrganize($))}
            {action('export', 'Dışa aktar', () => exportMarkdown($))}
            <Button key="close" plain dimColor label="✕" onPress={() => closePane($)} />
          </Box>
        </Box>

        <Box gap="md" alignItems="center">
          {tabButton('map', 'Harita', all.length)}
          {tabButton('branches', '⑂ Dallar', openBranches.length)}
          {tabButton('toc', 'İçindekiler')}
        </Box>

        {v.tab === 'map' ? mapTab() : v.tab === 'branches' ? branchesTab() : await tocTab()}
      </Box>
    )
  })
}
