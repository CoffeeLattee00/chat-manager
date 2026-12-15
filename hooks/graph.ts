// The map's pure parts: no engine calls, so they are easy to test and reuse.

import type { Link, LinkKind, Node } from '../types'

// ---------- text ----------

export const lower = (text: string) => text.toLocaleLowerCase('tr')

export const clean = (text: string) =>
  text
    .replace(/```[\s\S]*?```/g, ' [kod] ')
    .replace(/[#*_`>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()

export const cut = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text

export const titleOf = (text: string) => {
  const line =
    text
      .split('\n')
      .map(one => clean(one))
      .find(one => one.length > 0) ?? 'Başlıksız'

  return cut(line, 60)
}

export const previewOf = (text: string) => cut(clean(text), 220)

const pad = (n: number) => String(n).padStart(2, '0')

export const dayOf = (ms: number) => {
  const d = new Date(ms)

  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export const dateOf = (ms: number) => {
  const d = new Date(ms)

  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export const projectName = (root: string) =>
  root.split(/[\\/]/).filter(Boolean).at(-1) ?? root

export const fileSafe = (text: string) =>
  text.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').trim() || 'chat-manager'

/** The same answer saved twice: the same text once spaces are evened. */
export const textKey = (text: string) => clean(text)

// ---------- reading what the store holds ----------

const KINDS: readonly LinkKind[] = ['ilgili', 'devami', 'ornek', 'karsit']

const asLinks = (value: unknown): Link[] =>
  Array.isArray(value)
    ? value.filter(
        (one): one is Link =>
          typeof one === 'object' &&
          one !== null &&
          typeof (one as Link).to === 'string' &&
          KINDS.includes((one as Link).kind),
      )
    : []

/** Old saves (the first versions' bookmarks) get the map's new fields. */
export const asNodes = (value: unknown): Node[] =>
  Array.isArray(value)
    ? value
        .filter(one => typeof one === 'object' && one !== null && typeof one.id === 'string')
        .map(one => {
          const raw = one as Partial<Node> & { createdAt?: number }
          const createdAt = typeof raw.createdAt === 'number' ? raw.createdAt : 0

          return {
            title: 'Başlıksız',
            text: '',
            question: '',
            note: '',
            isStarred: false,
            parentId: null,
            order: createdAt,
            branch: null,
            branchAt: null,
            sessionId: '',
            project: '',
            requestId: null,
            ...raw,
            createdAt,
            links: asLinks(raw.links),
          } as Node
        })
    : []

export const asStrings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : []

// ---------- the tree ----------

const byOrder = (a: Node, b: Node) => a.order - b.order || a.createdAt - b.createdAt

export const isTopic = (node: Node) => node.text.trim().length === 0

export const childrenOf = (list: readonly Node[], id: string | null) => {
  const ids = new Set(list.map(one => one.id))

  return list
    .filter(one =>
      id === null ? one.parentId === null || !ids.has(one.parentId) : one.parentId === id,
    )
    .sort(byOrder)
}

/** From the top down to the node's parent. */
export const ancestorsOf = (list: readonly Node[], id: string) => {
  const byId = new Map(list.map(one => [one.id, one]))
  const chain: Node[] = []
  const seen = new Set<string>([id])
  let parent = byId.get(id)?.parentId ?? null

  while (parent !== null && !seen.has(parent) && byId.has(parent)) {
    const node = byId.get(parent) as Node
    chain.unshift(node)
    seen.add(parent)
    parent = node.parentId
  }

  return chain
}

export const pathOf = (list: readonly Node[], id: string) =>
  ancestorsOf(list, id)
    .map(one => one.title)
    .join(' › ')

export const descendantsOf = (list: readonly Node[], id: string) => {
  const found = new Set<string>()
  const walk = (from: string) => {
    for (const child of list.filter(one => one.parentId === from)) {
      if (!found.has(child.id)) {
        found.add(child.id)
        walk(child.id)
      }
    }
  }
  walk(id)

  return found
}

const nextOrder = (list: readonly Node[], parentId: string | null) =>
  Math.max(0, ...childrenOf(list, parentId).map(one => one.order)) + 1

/** Under a new parent (null: the top), last among its siblings. */
export const moveNode = (list: Node[], id: string, parentId: string | null): Node[] => {
  if (parentId === id || (parentId !== null && descendantsOf(list, id).has(parentId))) {
    return list
  }
  const order = nextOrder(
    list.filter(one => one.id !== id),
    parentId,
  )

  return list.map(one => (one.id === id ? { ...one, parentId, order } : one))
}

/** One place up (-1) or down (+1) among its siblings. */
export const shiftNode = (list: Node[], id: string, step: -1 | 1): Node[] => {
  const node = list.find(one => one.id === id)
  if (node === undefined) {
    return list
  }
  const siblings = childrenOf(list, node.parentId)
  const at = siblings.findIndex(one => one.id === id)
  const other = siblings[at + step]
  if (other === undefined) {
    return list
  }
  // Renumber the whole row, so equal orders never stall a move.
  const row = [...siblings]
  row[at] = other
  row[at + step] = node
  const orderOf = new Map(row.map((one, i) => [one.id, i + 1]))

  return list.map(one => (orderOf.has(one.id) ? { ...one, order: orderOf.get(one.id) as number } : one))
}

/** Gone: its children move up to its parent, the links to it go too. */
export const removeNode = (list: Node[], id: string): Node[] => {
  const node = list.find(one => one.id === id)

  return list
    .filter(one => one.id !== id)
    .map(one => ({
      ...one,
      parentId: one.parentId === id ? (node?.parentId ?? null) : one.parentId,
      links: one.links.filter(link => link.to !== id),
    }))
}

// ---------- relations ----------

export const LINK_KINDS: readonly { kind: LinkKind; label: string }[] = [
  { kind: 'ilgili', label: '↔ İlgili' },
  { kind: 'devami', label: '→ Devamı' },
  { kind: 'ornek', label: '◇ Örneği' },
  { kind: 'karsit', label: '⇄ Karşıt' },
]

const SYMMETRIC: ReadonlySet<LinkKind> = new Set(['ilgili', 'karsit'])

/** How a relation reads from the node it is shown on. */
export const relationLabel = (kind: LinkKind, isOutgoing: boolean) => {
  switch (kind) {
    case 'ilgili':
      return '↔ İlgili'
    case 'karsit':
      return '⇄ Karşıt'
    case 'devami':
      return isOutgoing ? '→ Devamı' : '← Öncesi'
    case 'ornek':
      return isOutgoing ? '◇ Örneği' : '◇ Şunun örneği'
  }
}

export type Relation = { kind: LinkKind; isOutgoing: boolean; node: Node }

/** Every relation the node takes part in, from its side. */
export const relationsOf = (list: readonly Node[], id: string): Relation[] => {
  const byId = new Map(list.map(one => [one.id, one]))
  const own = byId.get(id)
  const out: Relation[] = (own?.links ?? [])
    .filter(link => byId.has(link.to))
    .map(link => ({ kind: link.kind, isOutgoing: true, node: byId.get(link.to) as Node }))
  const incoming: Relation[] = list
    .filter(one => one.id !== id)
    .flatMap(one =>
      one.links
        .filter(link => link.to === id)
        .map(link => ({ kind: link.kind, isOutgoing: false, node: one })),
    )

  return [...out, ...incoming]
}

const hasLink = (list: readonly Node[], from: string, to: string, kind: LinkKind) =>
  list.some(
    one =>
      (one.id === from && one.links.some(l => l.to === to && l.kind === kind)) ||
      (SYMMETRIC.has(kind) && one.id === to && one.links.some(l => l.to === from && l.kind === kind)),
  )

export const addLink = (list: Node[], from: string, to: string, kind: LinkKind): Node[] => {
  if (from === to || !list.some(one => one.id === to) || hasLink(list, from, to, kind)) {
    return list
  }

  return list.map(one => (one.id === from ? { ...one, links: [...one.links, { to, kind }] } : one))
}

/** The relation between the two, whichever side holds it. */
export const removeLink = (list: Node[], a: string, b: string, kind: LinkKind): Node[] =>
  list.map(one =>
    one.id === a || one.id === b
      ? {
          ...one,
          links: one.links.filter(
            l => !(l.kind === kind && (l.to === (one.id === a ? b : a))),
          ),
        }
      : one,
  )

// ---------- search ----------

export const matches = (list: readonly Node[], node: Node, query: string) => {
  const words = lower(query).split(/\s+/).filter(Boolean)
  const hay = lower(
    `${node.title} ${node.text} ${node.question} ${node.note} ${node.project} ${pathOf(list, node.id)}`,
  )

  return words.every(word => hay.includes(word))
}

// ---------- copies ----------

/**
 * One node per answer: the oldest stays and takes over what its copies held
 * (a star, a note, a place on the tree, relations). Topics are never merged.
 */
export const dedupe = (list: Node[]): Node[] => {
  const kept = new Map<string, Node>()
  const renamed = new Map<string, string>()

  for (const one of [...list].sort((a, b) => a.createdAt - b.createdAt)) {
    const key = isTopic(one) ? `topic:${one.id}` : textKey(one.text)
    const first = kept.get(key)
    if (first === undefined) {
      kept.set(key, one)
      continue
    }
    renamed.set(one.id, first.id)
    kept.set(key, {
      ...first,
      isStarred: first.isStarred || one.isStarred,
      note: first.note || one.note,
      question: first.question || one.question,
      parentId: first.parentId ?? one.parentId,
      requestId: first.requestId ?? one.requestId,
      branch: first.branch ?? one.branch,
      branchAt: first.branchAt ?? one.branchAt,
      links: [...first.links, ...one.links],
    })
  }
  const to = (id: string) => renamed.get(id) ?? id

  return [...kept.values()].map(one => ({
    ...one,
    parentId: one.parentId === null ? null : to(one.parentId),
    links: one.links
      .map(link => ({ ...link, to: to(link.to) }))
      .filter(
        (link, i, all) =>
          link.to !== one.id && all.findIndex(o => o.to === link.to && o.kind === link.kind) === i,
      ),
  }))
}

// ---------- the table of contents ----------

export type Question = {
  /** 1-based, in the order asked. */
  number: number
  question: string
  answer: string
}

export type Row = { role: 'user' | 'assistant'; text: string; toolResults?: readonly unknown[] }

/** What the person typed, without what the app wraps around it. */
const tidy = (text: string) =>
  text
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '')
    .replace(/<pasted_content[^>]*>[\s\S]*?<\/pasted_content[^>]*>/g, '[yapıştırılan metin]')
    .replace(/^\[Image[^\]\n]*\]\s*$/gm, '')
    .trim()

const hasResults = (row: Row) => (row.toolResults?.length ?? 0) > 0

/** A row the person typed: not a tool's result, a command or a notice. */
const isAsked = (row: Row) => {
  if (row.role !== 'user' || hasResults(row)) {
    return false
  }
  const text = tidy(row.text)

  return text.length > 0 && !text.startsWith('<') && !/^\[Request interrupted/.test(text)
}

/**
 * The conversation's questions, each with Claude's answer: what Claude wrote
 * after its last tool call of that turn (the reply itself), or all it wrote
 * when it ended on a tool call.
 */
export const tocOf = (rows: readonly Row[]): Question[] => {
  const found: { question: string; all: string[]; tail: string[] }[] = []

  for (const row of rows) {
    const last = found[found.length - 1]
    if (isAsked(row)) {
      found.push({ question: tidy(row.text), all: [], tail: [] })
    } else if (last !== undefined && row.role === 'user' && hasResults(row)) {
      last.tail = []
    } else if (last !== undefined && row.role === 'assistant' && row.text.trim()) {
      last.all.push(row.text.trim())
      last.tail.push(row.text.trim())
    }
  }

  return found.map((one, i) => ({
    number: i + 1,
    question: one.question,
    answer: (one.tail.length > 0 ? one.tail : one.all).join('\n\n'),
  }))
}

/**
 * The rows of a transcript file's whole lines (JSON, one per line): what the
 * person and Claude wrote in the main conversation, with every message from
 * before a compaction; no summaries, subagents or the engine's own notes.
 */
export const rowsOfTranscript = (text: string): Row[] => {
  const rows: Row[] = []

  for (const line of text.split('\n')) {
    // Most lines are the engine's bookkeeping; only these two are parsed.
    if (!line.includes('"type":"user"') && !line.includes('"type":"assistant"')) {
      continue
    }
    let record: Record<string, unknown>
    try {
      record = JSON.parse(line) as Record<string, unknown>
    } catch {
      continue
    }
    const isSkipped =
      record.isSidechain === true ||
      record.isMeta === true ||
      record.isCompactSummary === true ||
      record.isVisibleInTranscriptOnly === true
    if ((record.type !== 'user' && record.type !== 'assistant') || isSkipped) {
      continue
    }
    const content = (record.message as { content?: unknown } | undefined)?.content
    const blocks: { type?: unknown; text?: unknown }[] =
      typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? content : []
    const text = blocks
      .filter(block => block?.type === 'text' && typeof block.text === 'string')
      .map(block => block.text as string)
      .join('\n\n')
    if (record.type === 'user') {
      rows.push({ role: 'user', text, toolResults: blocks.filter(block => block?.type === 'tool_result') })
    } else {
      rows.push({ role: 'assistant', text })
    }
  }

  return rows
}

/** A string's length in UTF-8 bytes, as a file counts it. */
export const utf8Length = (text: string) => {
  let bytes = 0
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (code < 0x80) {
      bytes += 1
    } else if (code < 0x800) {
      bytes += 2
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      bytes += 4
      i += 1
    } else {
      bytes += 3
    }
  }

  return bytes
}

// ---------- export ----------

const mermaidId = (id: string) => `n${id.replace(/[^A-Za-z0-9]/g, '')}`
const mermaidText = (text: string) => cut(text.replace(/["[\]{}()<>|#]/g, ' '), 50)

export const toMarkdown = (list: readonly Node[], now: number) => {
  const lines = [
    '# Chat Manager',
    '',
    `_Dışa aktarıldı: ${dateOf(now)} · ${list.length} düğüm_`,
    '',
  ]
  const walk = (parentId: string | null, depth: number) => {
    for (const node of childrenOf(list, parentId)) {
      const mark = `${node.isStarred ? '★ ' : ''}${node.branch === 'open' ? '↩ ' : ''}`
      lines.push(`${'#'.repeat(Math.min(depth + 2, 6))} ${mark}${node.title}`, '')
      if (node.question) {
        lines.push(`> **Soru:** ${node.question.replace(/\n/g, '\n> ')}`, '')
      }
      if (node.note) {
        lines.push(`> **Not:** ${node.note.replace(/\n/g, '\n> ')}`, '')
      }
      for (const rel of relationsOf(list, node.id)) {
        lines.push(`- ${relationLabel(rel.kind, rel.isOutgoing)}: ${rel.node.title}`)
      }
      if (relationsOf(list, node.id).length > 0) {
        lines.push('')
      }
      if (node.text) {
        lines.push(node.text, '')
      }
      walk(node.id, depth + 1)
    }
  }
  walk(null, 0)

  // The whole picture as a diagram any Mermaid viewer draws.
  const graph = ['```mermaid', 'graph TD']
  for (const node of list) {
    graph.push(`  ${mermaidId(node.id)}["${mermaidText(node.title)}"]`)
  }
  for (const node of list) {
    if (node.parentId !== null && list.some(one => one.id === node.parentId)) {
      graph.push(`  ${mermaidId(node.parentId)} --> ${mermaidId(node.id)}`)
    }
    for (const link of node.links) {
      if (list.some(one => one.id === link.to)) {
        const label = relationLabel(link.kind, true).replace(/^\S+\s/, '')
        graph.push(`  ${mermaidId(node.id)} -.${label}.- ${mermaidId(link.to)}`)
      }
    }
  }
  graph.push('```')

  return [...lines, '---', '', '## Diyagram', '', ...graph, ''].join('\n')
}

// ---------- Claude's plan ----------

/** What Claude proposes; ids are a node's own, a topic's key or `q<number>`. */
export type Plan = {
  topics: { key: string; title: string; parent: string | null }[]
  place: { id: string; parent: string | null }[]
  links: { from: string; to: string; kind: LinkKind }[]
  branches: string[]
}

export const PLAN_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['topics', 'place', 'links', 'branches'],
  properties: {
    topics: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['key', 'title', 'parent'],
        properties: {
          key: { type: 'string' },
          title: { type: 'string' },
          parent: { type: ['string', 'null'] },
        },
      },
    },
    place: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'parent'],
        properties: { id: { type: 'string' }, parent: { type: ['string', 'null'] } },
      },
    },
    links: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['from', 'to', 'kind'],
        properties: {
          from: { type: 'string' },
          to: { type: 'string' },
          kind: { type: 'string', enum: [...KINDS] },
        },
      },
    },
    branches: { type: 'array', items: { type: 'string' } },
  },
} as const

/** The prompt Claude organizes from: the map as it stands and the questions. */
export const planPrompt = (list: readonly Node[], questions: readonly Question[]) => {
  const saved = new Set(list.map(one => textKey(one.text)).filter(Boolean))
  const nodes = list.map(one => ({
    id: one.id,
    title: one.title,
    parent: one.parentId,
    question: cut(clean(one.question), 200),
    text: cut(clean(one.text), 500),
  }))
  const open = questions
    .filter(q => q.answer && !saved.has(textKey(q.answer)))
    .slice(-60)
    .map(q => ({ id: `q${q.number}`, question: cut(clean(q.question), 200), answer: cut(clean(q.answer), 400) }))

  return [
    'Bir kişinin bir yapay zekâ ile yaptığı konuşmalardan bir bilgi haritası kuruyorsun.',
    'Bilgi düz bir liste değildir: konular, alt konular ve aralarındaki ilişkiler vardır; konu bazen ikiye ayrılır ve kişi sonra öbür tarafa döner.',
    '',
    'Elindekiler:',
    '- "nodes": haritada zaten olan düğümler (id, başlık, üst düğüm, soru, metin).',
    '- "questions": bu sohbette sorulan ama henüz haritaya eklenmemiş sorular (id q<numara>).',
    '',
    'Görevin, JSON olarak:',
    '- "topics": gerekiyorsa yeni konu başlıkları. key "t1", "t2"… olsun; title kısa ve Türkçe; parent başka bir topic key\'i, bir node id ya da null.',
    '- "place": bir node\'un ya da önemli bir sorunun nereye ait olduğu. id bir node id ya da q<numara>; parent bir topic key\'i, bir node id ya da null. Önemsiz, selamlaşma ya da tekrar niteliğindeki soruları ekleme.',
    '- "links": düğümler arası ilişkiler. kind: "ilgili" (birbiriyle ilgili), "devami" (from\'un devamı to), "ornek" (to, from\'un bir örneği), "karsit" (çelişiyor ya da karşıt). Yalnızca gerçekten anlamlı ilişkiler.',
    '- "branches": açılıp tamamlanmamış, sonra dönülmesi gereken konuların id\'leri (node id ya da q<numara>).',
    'Var olan yapıyı bozma; yalnızca iyileştir. Emin değilsen ekleme.',
    '',
    JSON.stringify({ nodes, questions: open }),
  ].join('\n')
}

export type PlanContext = {
  now: number
  sessionId: string
  project: string
  questions: readonly Question[]
}

/** The map with Claude's plan applied, and what changed. */
export const applyPlan = (list: Node[], plan: Plan, ctx: PlanContext) => {
  let next = [...list]
  const keyToId = new Map<string, string>()
  let made = 0
  let placed = 0
  let linked = 0
  let branched = 0

  const fresh = (suffix: string, fields: Partial<Node>): Node => ({
    id: `${ctx.now}-${suffix}`,
    title: 'Başlıksız',
    text: '',
    question: '',
    note: '',
    isStarred: false,
    parentId: null,
    order: ctx.now,
    links: [],
    branch: null,
    branchAt: null,
    sessionId: ctx.sessionId,
    project: ctx.project,
    requestId: null,
    createdAt: ctx.now,
    ...fields,
  })

  for (const [i, topic] of plan.topics.entries()) {
    const title = cut(clean(topic.title), 60)
    if (title && !keyToId.has(topic.key)) {
      const node = fresh(`t${i}`, { title })
      keyToId.set(topic.key, node.id)
      next.push(node)
      made += 1
    }
  }

  // A question becomes a node only when the plan uses it.
  const used = new Set([
    ...plan.place.map(p => p.id),
    ...plan.links.flatMap(l => [l.from, l.to]),
    ...plan.branches,
  ])
  for (const q of ctx.questions) {
    const key = `q${q.number}`
    if (used.has(key) && q.answer && !keyToId.has(key)) {
      const node = fresh(`q${q.number}`, { title: titleOf(q.question), question: q.question, text: q.answer })
      keyToId.set(key, node.id)
      next.push(node)
      made += 1
    }
  }

  const resolve = (ref: string | null) =>
    ref === null ? null : (keyToId.get(ref) ?? (next.some(one => one.id === ref) ? ref : undefined))

  for (const topic of plan.topics) {
    const id = keyToId.get(topic.key)
    const parent = resolve(topic.parent)
    if (id !== undefined && parent !== undefined && parent !== null) {
      next = moveNode(next, id, parent)
    }
  }
  for (const p of plan.place) {
    const id = resolve(p.id)
    const parent = resolve(p.parent)
    if (id && parent !== undefined) {
      const before = next.find(one => one.id === id)?.parentId
      if (before !== parent) {
        const moved = moveNode(next, id, parent)
        if (moved !== next) {
          next = moved
          placed += 1
        }
      }
    }
  }
  for (const l of plan.links) {
    const from = resolve(l.from)
    const to = resolve(l.to)
    if (from && to && KINDS.includes(l.kind)) {
      const linkedList = addLink(next, from, to, l.kind)
      if (linkedList !== next) {
        next = linkedList
        linked += 1
      }
    }
  }
  for (const ref of plan.branches) {
    const id = resolve(ref)
    if (id) {
      next = next.map(one => {
        if (one.id === id && one.branch === null) {
          branched += 1

          return { ...one, branch: 'open', branchAt: ctx.now }
        }

        return one
      })
    }
  }

  return { list: next, made, placed, linked, branched }
}

/** Reads Claude's reply as a plan, tolerating a fenced or wrapped one. */
export const parsePlan = (text: string): Plan | null => {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) {
    return null
  }
  try {
    const raw = JSON.parse(text.slice(start, end + 1)) as Partial<Plan>
    const strings = (v: unknown) => (typeof v === 'string' ? v : null)

    return {
      topics: (Array.isArray(raw.topics) ? raw.topics : []).flatMap(t =>
        strings(t?.key) && strings(t?.title)
          ? [{ key: t.key, title: t.title, parent: strings(t.parent) }]
          : [],
      ),
      place: (Array.isArray(raw.place) ? raw.place : []).flatMap(p =>
        strings(p?.id) ? [{ id: p.id, parent: strings(p.parent) }] : [],
      ),
      links: (Array.isArray(raw.links) ? raw.links : []).flatMap(l =>
        strings(l?.from) && strings(l?.to) && KINDS.includes(l.kind)
          ? [{ from: l.from, to: l.to, kind: l.kind }]
          : [],
      ),
      branches: (Array.isArray(raw.branches) ? raw.branches : []).filter(
        (b): b is string => typeof b === 'string',
      ),
    }
  } catch {
    return null
  }
}
