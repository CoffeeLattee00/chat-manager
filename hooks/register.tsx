import { atom, read, update } from 'claude-code'
import type { EngineInterface as Engine, Register } from 'claude-code'

import type { Bookmark, View } from '../types'

const PANE = 'chat-manager'
const MAX_BOOKMARKS = 500
const ALL = ''
const STARRED = '★'
const ACCENT = '#d97757'
const CARD_HOVER = 'rgba(127, 127, 127, 0.08)'
// Gutter widths beside the message box: the full button fits from ROOMY,
// the slim one (no inner padding) from SLIM; below that it stands above.
const ROOMY_COLUMNS = 5
const SLIM_COLUMNS = 2

// Change a tag when that value's fields change: it declines what an earlier
// version stored in the session, which outlives a reload.
const bookmarks = atom({ plugin: 'chat-manager', key: 'bookmarks' } as const, [], {
  shape: 'bookmarks-2',
})
const folders = atom({ plugin: 'chat-manager', key: 'folders' } as const, [], {
  shape: 'folders-1',
})
const INITIAL_VIEW: View = {
  query: '',
  filter: ALL,
  openId: null,
  editing: null,
  isAddingFolder: false,
}
const view = atom({ plugin: 'chat-manager', key: 'view' } as const, INITIAL_VIEW, {
  shape: 'view-3',
})

// ---------- pure helpers ----------

const lower = (text: string) => text.toLocaleLowerCase('tr')

// What the store holds may come from an older version: fill the new fields.
const asBookmarks = (value: unknown): Bookmark[] =>
  Array.isArray(value)
    ? value.map(one => ({
        note: '',
        folder: null,
        isStarred: false,
        requestId: null,
        project: '',
        ...(one as Partial<Bookmark>),
      }) as Bookmark)
    : []

const asStrings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : []

const clean = (text: string) =>
  text
    .replace(/```[\s\S]*?```/g, ' [kod] ')
    .replace(/[#*_`>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()

const titleOf = (text: string) => {
  const line =
    text
      .split('\n')
      .map(one => clean(one))
      .find(one => one.length > 0) ?? 'Başlıksız'

  return line.length > 60 ? `${line.slice(0, 57)}...` : line
}

const previewOf = (text: string) => {
  const flat = clean(text)

  return flat.length > 220 ? `${flat.slice(0, 217)}...` : flat
}

const pad = (n: number) => String(n).padStart(2, '0')

const dayOf = (ms: number) => {
  const d = new Date(ms)

  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

const dateOf = (ms: number) => {
  const d = new Date(ms)

  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const projectName = (root: string) =>
  root.split(/[\\/]/).filter(Boolean).at(-1) ?? root

const fileSafe = (text: string) =>
  text.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').trim() || 'yer-imleri'

const inFilter = (bookmark: Bookmark, filter: string) =>
  filter === ALL ||
  (filter === STARRED ? bookmark.isStarred : bookmark.folder === filter)

const matches = (bookmark: Bookmark, query: string) => {
  const words = lower(query).split(/\s+/).filter(Boolean)
  const hay = lower(
    `${bookmark.title} ${bookmark.text} ${bookmark.note} ${bookmark.folder ?? ''} ${bookmark.project}`,
  )

  return words.every(word => hay.includes(word))
}

// Starred first, then newest first.
const ordered = (list: readonly Bookmark[]) =>
  [...list].sort(
    (a, b) =>
      Number(b.isStarred) - Number(a.isStarred) || b.createdAt - a.createdAt,
  )

const filterLabel = (filter: string) =>
  filter === ALL ? 'Tümü' : filter === STARRED ? 'Yıldızlı' : filter

const toMarkdown = (list: readonly Bookmark[], label: string, now: number) =>
  [
    `# Yer imleri: ${label}`,
    '',
    `_Dışa aktarıldı: ${dateOf(now)} · ${list.length} yer imi_`,
    '',
    ...list.flatMap(b => [
      '---',
      '',
      `## ${b.isStarred ? '★ ' : ''}${b.title}`,
      '',
      `_${dateOf(b.createdAt)} · ${b.project || 'proje yok'} · ${b.folder ?? 'Klasörsüz'}_`,
      '',
      ...(b.note ? [`> **Not:** ${b.note.replace(/\n/g, '\n> ')}`, ''] : []),
      b.text,
      '',
    ]),
  ].join('\n')

// The same answer, bookmarked twice: the same text once spaces are evened.
function textKey(text: string) {
  return clean(text)
}

// One bookmark per answer: the oldest stays, taking over what its copies
// held (a star, a note, a folder, its place in the chat).
function dedupe(list: Bookmark[]) {
  const kept = new Map<string, Bookmark>()

  for (const one of [...list].sort((a, b) => a.createdAt - b.createdAt)) {
    const key = textKey(one.text)
    const first = kept.get(key)
    kept.set(
      key,
      first === undefined
        ? one
        : {
            ...first,
            isStarred: first.isStarred || one.isStarred,
            note: first.note || one.note,
            folder: first.folder ?? one.folder,
            requestId: first.requestId ?? one.requestId,
          },
    )
  }

  return [...kept.values()]
}

// ---------- engine calls (top-level, as the validator requires) ----------

// Pull the shared (all sessions) lists into this session's state.
async function sync($: Engine) {
  const list = asBookmarks(await $.store.get('bookmarks'))
  const dirs = asStrings(await $.store.get('folders'))
  await update($, bookmarks, () => list)
  await update($, folders, () => dirs)
}

// Read-modify-write on the shared store, retried if another session wrote
// in between.
async function mutateBookmarks($: Engine, change: (list: Bookmark[]) => Bookmark[]) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const held = await $.store.get('bookmarks', { isVersioned: true })
    const list = change(asBookmarks(held.value)).slice(-MAX_BOOKMARKS)
    const { isSet } = await $.store.set('bookmarks', list, {
      ifVersion: held.version,
    })

    if (isSet) {
      await update($, bookmarks, () => list)

      return list
    }
  }

  throw new Error('Yer imleri kaydedilemedi, tekrar deneyin.')
}

async function mutateFolders($: Engine, change: (list: string[]) => string[]) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const held = await $.store.get('folders', { isVersioned: true })
    const list = change(asStrings(held.value))
    const { isSet } = await $.store.set('folders', list, {
      ifVersion: held.version,
    })

    if (isSet) {
      await update($, folders, () => list)

      return list
    }
  }

  throw new Error('Klasörler kaydedilemedi, tekrar deneyin.')
}

async function setView($: Engine, change: (current: View) => View) {
  await update($, view, current => change({ ...INITIAL_VIEW, ...current }))
}

async function add(
  $: Engine,
  args: { text: string; title?: string; requestId: string | null },
) {
  const createdAt = await $.clock.now()
  const { filter } = { ...INITIAL_VIEW, ...(await read($, view)) }
  const isFolder = filter !== ALL && filter !== STARRED
  const bookmark: Bookmark = {
    id: `${createdAt}-${Math.random().toString(36).slice(2, 8)}`,
    title: args.title?.trim() || titleOf(args.text),
    text: args.text,
    note: '',
    folder: isFolder ? filter : null,
    isStarred: false,
    sessionId: await $.session.id(),
    project: projectName(await $.session.root()),
    requestId: args.requestId,
    createdAt,
  }
  // Saved quietly: the pane opens only when the person asks for it. An answer
  // already bookmarked is not added again.
  let existing: Bookmark | undefined
  await mutateBookmarks($, list => {
    existing = list.find(one => textKey(one.text) === textKey(bookmark.text))

    return existing === undefined ? [...list, bookmark] : list
  })

  return { bookmark: existing ?? bookmark, isNew: existing === undefined }
}

// The toast for a bookmark just asked for.
function addedText(added: { bookmark: Bookmark; isNew: boolean }) {
  return added.isNew
    ? `Yer imi eklendi: ${added.bookmark.title}`
    : `Bu cevap zaten yer imlerinde: ${added.bookmark.title}`
}

// Copies made before duplicates were refused, merged once.
async function removeDuplicates($: Engine) {
  const list = asBookmarks(await $.store.get('bookmarks'))

  if (dedupe(list).length < list.length) {
    const before = list.length
    const after = await mutateBookmarks($, dedupe)
    $.ui.toast(`${before - after.length} kopya yer imi temizlendi.`)
  }
}

async function patch($: Engine, id: string, change: Partial<Bookmark>) {
  await mutateBookmarks($, list =>
    list.map(one => (one.id === id ? { ...one, ...change } : one)),
  )
}

async function removeBookmark($: Engine, id: string) {
  await mutateBookmarks($, list => list.filter(one => one.id !== id))
  await setView($, v => ({ ...v, openId: null, editing: null }))
}

async function addFolder($: Engine, raw: string) {
  const name = raw.trim().slice(0, 40)

  if (name.length > 0 && name !== STARRED) {
    await mutateFolders($, list => (list.includes(name) ? list : [...list, name]))
    await setView($, v => ({ ...v, isAddingFolder: false, filter: name }))
  } else {
    await setView($, v => ({ ...v, isAddingFolder: false }))
  }
}

async function removeFolder($: Engine, name: string) {
  await mutateBookmarks($, list =>
    list.map(one => (one.folder === name ? { ...one, folder: null } : one)),
  )
  await mutateFolders($, list => list.filter(one => one !== name))
  await setView($, v => ({ ...v, filter: ALL }))
  $.ui.toast(`"${name}" klasörü silindi; içindekiler Klasörsüz'e taşındı.`)
}

async function jump($: Engine, bookmark: Bookmark) {
  if (bookmark.requestId === null) {
    $.ui.toast('Bu cevabın ekrandaki yeri bilinmiyor; metni kopyalayabilirsin.')

    return
  }
  const result = await $.ui.scroll({
    to: { requestId: bookmark.requestId },
    block: 'start',
  })
  if ('deny' in result) {
    $.ui.toast(`Gidilemedi: ${result.deny}`)
  }
}

async function copy($: Engine, bookmark: Bookmark, surface: string) {
  const result = await $.ui.copy({ text: bookmark.text, surface: surface as never })
  $.ui.toast(result.isCopied ? 'Panoya kopyalandı.' : 'Kopyalanamadı.')
}

async function insertIntoPrompt($: Engine, bookmark: Bookmark) {
  const quoted = bookmark.text.replace(/^/gm, '> ')
  const result = await $.prompt.fill({ text: `${quoted}\n\n`, mode: 'insert' })
  if (!result.isFilled) {
    $.ui.toast('Yazı kutusuna eklenemedi; Kopyala ile deneyebilirsin.')
  }
}

async function exportMarkdown($: Engine, list: readonly Bookmark[], label: string) {
  if (list.length === 0) {
    $.ui.toast('Dışa aktarılacak yer imi yok.')

    return
  }
  const now = await $.clock.now()
  const name = `${fileSafe(label)} ${dayOf(now)}.md`
  await $.fs.write(`${await homeOf($)}\\Documents\\Chat Manager\\${name}`, toMarkdown(list, label, now))
  $.ui.toast(`Kaydedildi: Belgeler\\Chat Manager\\${name}`)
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

// One-time import of what the earlier "yer-imi" mod saved, when this
// plugin's own store is still empty.
async function importOldBookmarks($: Engine) {
  if ((await $.store.keys()).length > 0) {
    return
  }
  const dir = `${await homeOf($)}\\.claude\\plugins\\store`
  if (!(await $.fs.exists(dir))) {
    return
  }
  // The first mod (yer-imi), and Chat Manager installed from elsewhere (a
  // local folder before GitHub): each source keeps its own store file.
  const old = (await $.fs.list(dir)).filter(
    one => one.kind === 'file' && /^(yer-imi|chat-manager)_.*\.json$/.test(one.name),
  )
  const found: Bookmark[] = []
  const dirs: string[] = []
  for (const file of old) {
    try {
      const data = JSON.parse(await $.fs.read(`${dir}\\${file.name}`)) as {
        bookmarks?: unknown
        folders?: unknown
      }
      found.push(...asBookmarks(data.bookmarks))
      dirs.push(...asStrings(data.folders))
    } catch {
      // An unreadable old file is skipped.
    }
  }
  if (found.length === 0 && dirs.length === 0) {
    return
  }
  const unique = [...new Map(found.map(one => [one.id, one])).values()]
  await mutateBookmarks($, list => [...list, ...unique])
  await mutateFolders($, list => [...new Set([...list, ...dirs])])
  $.ui.toast(`${unique.length} yer imi Chat Manager'a aktarıldı.`)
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
  await setView($, v => ({ ...v, editing: null, isAddingFolder: false }))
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

// ---------- hooks ----------

export const register: Register = on => {
  // requestId of each assistant block drawn in this session -> its text,
  // in the order first seen (newest last).
  const seen = new Map<string, string>()

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'yerimi',
      description: 'Son Claude cevabına yer imi koy (isteğe bağlı: başlık)',
    })
    await $.command.register({
      name: 'chat-manager',
      description: 'Chat Manager panelini aç',
    })
    await importOldBookmarks($)
    await removeDuplicates($)
    await sync($)

    return next(e)
  })

  // Remember which drawn block holds which text, so a bookmark can scroll
  // back to it. Draws the message unchanged.
  on('ui.render', { component: 'AssistantMessage' }, ($, e, next) => {
    // Map.set on a known key keeps its place, so the order stays "first seen".
    if (e.props.text.trim().length > 0) {
      seen.set(e.requestId, e.props.text)
    }

    return next(e)
  })

  on('command.run', { command: 'yerimi' }, async ($, e) => {
    const rows = await $.session.messages({ last: 40 })
    const last = Array.isArray(rows)
      ? [...rows].reverse().find(m => m.role === 'assistant' && m.text.trim())
      : undefined

    if (last === undefined) {
      return { text: 'Yer imi konacak bir Claude cevabı bulunamadı.' }
    }

    // Find the newest drawn block that belongs to that reply.
    const whole = clean(last.text)
    const requestId =
      [...seen.entries()].reverse().find(([, text]) => {
        const flat = clean(text)

        return flat.length > 0 && (whole.includes(flat.slice(0, 80)) || flat.includes(whole.slice(0, 80)))
      })?.[0] ?? null

    const added = await add($, { text: last.text, title: e.args, requestId })

    return { text: addedText(added) }
  })

  on('command.run', { command: 'chat-manager' }, async $ => {
    const isOpen = await togglePane($)

    return { text: isOpen ? 'Chat Manager açıldı.' : 'Chat Manager kapandı.' }
  })

  // The round button in the chat's bottom-right corner; a click toggles the
  // pane. The cell always fills the whole gutter beside the message box, so
  // its right edge is the chat's right edge, and the button sits there:
  // - a roomy gutter: the full button, in the corner;
  // - a narrow gutter (the left sidebar open): a slimmer button, still in the
  //   corner;
  // - no gutter at all: the corner is the message box's own, so the button
  //   stands right above it, still at the chat's right edge.
  on('ui.render', { component: 'BesidePrompt' }, ($, e, next) => {
    const canFloat = e.props.floatColumns >= 4 && e.props.floatRows >= 1

    if (!canFloat || (e.surface !== 'desktop' && e.surface !== 'terminal')) {
      return next(e)
    }
    const { Box, Client } = $.ui.resolve({ ...e, surface: e.surface })
    const gutter = Math.max(0, e.props.maxColumns)
    const seat =
      gutter >= ROOMY_COLUMNS ? 'corner' : gutter >= SLIM_COLUMNS ? 'slim' : 'above'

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

  // Desktop app: right-click on a Claude reply -> bookmark it.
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

    const save = async (useSelection: boolean) => {
      const body = useSelection && selected ? selected : text
      $.ui.toast(addedText(await add($, { text: body, requestId: row.requestId })))
    }

    return (
      <Box flexDirection="column">
        <Button key="bookmark" onPress={() => save(false)}>
          ☆ Bu cevaba yer imi koy
        </Button>
        {selected !== undefined && selected.length > 0 && (
          <Button key="bookmark-selection" onPress={() => save(true)}>
            ☆ Seçili metni yer imi olarak kaydet
          </Button>
        )}
      </Box>
    )
  })

  // The side pane.
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const v: View = { ...INITIAL_VIEW, ...(await read($, view)) }
    const { Box, Button, Input, Markdown, Select, Text } = $.ui.resolve(e)
    const all = await read($, bookmarks)
    const dirs = await read($, folders)
    const sessionId = await $.session.id()

    const inView = all.filter(b => inFilter(b, v.filter))
    const shown = ordered(inView.filter(b => matches(b, v.query)))
    const label = filterLabel(v.filter)
    const isFolder = v.filter !== ALL && v.filter !== STARRED

    const chip = (value: string, text: string, count: number) => {
      const isActive = v.filter === value

      return (
        <Button
          key={`chip:${value || 'all'}`}
          plain
          dimColor={!isActive}
          onPress={() => setView($, x => ({ ...x, filter: value, openId: null, editing: null }))}
        >
          <Text color={isActive ? ACCENT : undefined} weight={isActive ? 'semibold' : 'regular'}>
            {text}
          </Text>{' '}
          <Text dimColor>{count}</Text>
        </Button>
      )
    }

    const action = (key: string, text: string, run: () => unknown) => (
      <Button key={key} plain dimColor label={text} onPress={() => run()} />
    )

    const open = (id: string, editing: View['editing']) =>
      setView($, x => ({ ...x, openId: id, editing }))

    // A click on a card's title or preview shows the whole answer in the pane
    // (and brings the card's top into view); another click folds it back.
    const toggleOpen = async (id: string) => {
      const isOpening = v.openId !== id
      await setView($, x => ({ ...x, openId: isOpening ? id : null, editing: null }))

      if (isOpening) {
        // Only a nicety: the answer is open whether or not the pane moves.
        await $.ui.scroll({ to: { key: `card:${id}` }, in: PANE, block: 'start' }).catch(() => undefined)
      }
    }

    const editor = (b: Bookmark) => {
      if (v.openId !== b.id || v.editing === null) {
        return null
      }
      const close = () => setView($, x => ({ ...x, editing: null }))

      if (v.editing === 'note') {
        return (
          <Input
            key={`note:${b.id}`}
            rows={3}
            autoFocus
            placeholder="Bu yer imi için not…"
            value={b.note}
            submitLabel="kaydet"
            onSubmit={text => patch($, b.id, { note: text.trim() }).then(close)}
          />
        )
      }
      if (v.editing === 'title') {
        return (
          <Input
            key={`title:${b.id}`}
            autoFocus
            value={b.title}
            submitLabel="kaydet"
            onSubmit={text =>
              (text.trim() ? patch($, b.id, { title: text.trim().slice(0, 80) }) : Promise.resolve()).then(close)
            }
          />
        )
      }
      if (v.editing === 'move') {
        return (
          <Select
            key={`move:${b.id}`}
            label="Klasör"
            autoFocus
            value={b.folder ?? ''}
            options={[{ value: '', label: 'Klasörsüz' }, ...dirs.map(d => ({ value: d, label: d }))]}
            onSelect={value => patch($, b.id, { folder: value || null }).then(close)}
          />
        )
      }

      return (
        <Box gap="sm" alignItems="center">
          <Text size="footnote">Bu yer imi silinsin mi?</Text>
          <Button key={`confirm-del:${b.id}`} variant="primary" label="Sil" onPress={() => removeBookmark($, b.id)} />
          <Button key={`cancel-del:${b.id}`} plain dimColor label="Vazgeç" onPress={close} />
        </Box>
      )
    }

    const card = (b: Bookmark) => {
      const isOpen = v.openId === b.id
      const isHere = b.sessionId === sessionId
      const meta = [
        dateOf(b.createdAt),
        b.folder ?? 'Klasörsüz',
        isHere ? 'bu oturum' : b.project,
      ].filter(Boolean)

      return (
        <Box
          key={`card:${b.id}`}
          flexDirection="column"
          gap="xs"
          paddingX="sm"
          paddingY="sm"
          hover={{ backgroundColor: CARD_HOVER }}
        >
          {/* The title shrinks (one line, cut with …) so a long one never
              pushes the star past the card's edge; the star keeps its width. */}
          <Box justifyContent="space-between" alignItems="flex-start" gap="sm">
            <Box flexGrow={1} flexShrink={1} minWidth={0}>
              <Button key={`open:${b.id}`} plain label={b.title} onPress={() => toggleOpen(b.id)}>
                <Text weight="semibold" maxLines={1}>
                  {b.title}
                </Text>
              </Button>
            </Box>
            <Box flexShrink={0}>
              <Button
                key={`star:${b.id}`}
                plain
                dimColor={!b.isStarred}
                label={b.isStarred ? '★' : '☆'}
                onPress={() => patch($, b.id, { isStarred: !b.isStarred })}
              />
            </Box>
          </Box>
          <Text size="caption" dimColor>
            {meta.join(' · ')}
          </Text>
          {isOpen ? (
            <Box flexDirection="column" gap="xs">
              <Markdown key={`md:${b.id}`} text={b.text} />
              <Button key={`less:${b.id}`} plain dimColor label="▴ Daralt" onPress={() => toggleOpen(b.id)} />
            </Box>
          ) : (
            <Button key={`more:${b.id}`} plain label="Cevabın tamamını göster" onPress={() => toggleOpen(b.id)}>
              <Box flexDirection="column">
                <Text size="footnote" dimColor maxLines={2}>
                  {previewOf(b.text)}
                </Text>
                <Text size="caption" color={ACCENT}>
                  ▾ Tamamını göster
                </Text>
              </Box>
            </Button>
          )}
          {b.note.length > 0 && (
            <Text size="footnote" italic color={ACCENT}>
              ✎ {b.note}
            </Text>
          )}
          {editor(b)}
          <Box
            gap="sm"
            flexWrap="wrap"
            display={isOpen ? 'flex' : 'none'}
            hover={isOpen ? undefined : { display: 'flex' }}
          >
            {/* The desktop app lets no mod scroll its transcript, so Git is
                offered only in the terminal, where it works. */}
            {e.surface === 'terminal' &&
              isHere &&
              b.requestId !== null &&
              action(`go:${b.id}`, 'Git', () => jump($, b))}
            {action(`ins:${b.id}`, 'Sohbete ekle', () => insertIntoPrompt($, b))}
            <Button
              key={`copy:${b.id}`}
              plain
              dimColor
              label="Kopyala"
              onPress={press => copy($, b, press.surface)}
            />
            {action(`notebtn:${b.id}`, b.note ? 'Notu düzenle' : 'Not ekle', () => open(b.id, 'note'))}
            {action(`ren:${b.id}`, 'Adlandır', () => open(b.id, 'title'))}
            {action(`mv:${b.id}`, 'Taşı', () => open(b.id, 'move'))}
            {action(`del:${b.id}`, 'Sil', () => open(b.id, 'delete'))}
          </Box>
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
              Yer imleri · {all.length}
            </Text>
          </Box>
          <Box gap="sm" alignItems="center">
            <Button
              key="export"
              plain
              dimColor
              label="Dışa aktar"
              onPress={() => exportMarkdown($, shown, label)}
            />
            <Button key="close" plain dimColor label="✕" onPress={() => closePane($)} />
          </Box>
        </Box>

        <Input
          key="search"
          placeholder="Ara: başlık, metin, not…"
          value={v.query}
          submitLabel="ara"
          onInput={text => setView($, x => ({ ...x, query: text }))}
          onSubmit={text => setView($, x => ({ ...x, query: text }))}
        />

        <Box gap="sm" flexWrap="wrap" alignItems="center">
          {chip(ALL, 'Tümü', all.length)}
          {chip(STARRED, '★ Yıldızlı', all.filter(b => b.isStarred).length)}
          {dirs.map(d => chip(d, d, all.filter(b => b.folder === d).length))}
          {v.isAddingFolder ? (
            <Input
              key="new-folder"
              autoFocus
              placeholder="Klasör adı"
              submitLabel="ekle"
              onSubmit={name => addFolder($, name)}
            />
          ) : (
            <Button
              key="add-folder"
              plain
              dimColor
              label="+ Klasör"
              onPress={() => setView($, x => ({ ...x, isAddingFolder: true }))}
            />
          )}
        </Box>

        {isFolder && (
          <Box justifyContent="flex-end">
            <Button
              key={`del-folder:${v.filter}`}
              plain
              dimColor
              label={`"${v.filter}" klasörünü sil`}
              onPress={() => removeFolder($, v.filter)}
            />
          </Box>
        )}

        {all.length === 0 && (
          <Text dimColor size="footnote">
            Henüz yer imi yok. Bir Claude cevabına sağ tıklayıp “Bu cevaba yer
            imi koy”u seç ya da /yerimi yaz.
          </Text>
        )}
        {all.length > 0 && shown.length === 0 && (
          <Text dimColor size="footnote">
            {inView.length === 0 ? `${label} içinde yer imi yok.` : 'Aramayla eşleşen yer imi yok.'}
          </Text>
        )}

        <Box flexDirection="column" gap="xs">
          {shown.map(card)}
        </Box>
      </Box>
    )
  })
}
