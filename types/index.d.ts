/**
 * How two nodes relate. `ilgili` and `karsit` read the same both ways;
 * `devami` and `ornek` point from one node to the other.
 */
export type LinkKind = 'ilgili' | 'devami' | 'ornek' | 'karsit'

export type Link = { to: string; kind: LinkKind }

/**
 * One piece of knowledge on the map: a saved answer, or a topic of the
 * person's own (no text). The store keeps these under `bookmarks`, the name
 * the first version gave them.
 */
export type Node = {
  id: string
  title: string
  /** The saved answer; '' for a topic. */
  text: string
  /** The question that answer replied to, when known. */
  question: string
  note: string
  isStarred: boolean
  /** The node it sits under on the tree; null at the top. */
  parentId: string | null
  /** Its place among its siblings: smaller first. */
  order: number
  links: Link[]
  /** A branch the person means to come back to (open) or did (done). */
  branch: 'open' | 'done' | null
  branchAt: number | null
  sessionId: string
  project: string
  requestId: string | null
  createdAt: number
}

export type Tab = 'map' | 'branches' | 'toc'

export type Editing = 'note' | 'title' | 'move' | 'link' | 'child' | 'delete' | null

export type View = {
  tab: Tab
  query: string
  /** The node whose page is shown (its answer and connections); null: the list. */
  openId: string | null
  /** The page's less used actions are shown. */
  isMore: boolean
  /** Topics shown open on the map; every other one starts and stays folded. */
  expanded: string[]
  editing: Editing
  linkKind: LinkKind
  isAddingTopic: boolean
  /** The question of the table of contents shown in full, by its number. */
  tocOpen: number | null
  /** The question of the table of contents whose title is being edited. */
  tocEditing: number | null
  /** Claude is organizing the map. */
  isThinking: boolean
}

declare module 'claude-code' {
  interface PluginState {
    'chat-manager': {
      nodes: Shaped<Node[]>
      view: Shaped<View>
      /** Whether the last automatic change can still be undone. */
      canUndo: Shaped<boolean>
      /** Titles the person gave questions of the table of contents, by tocKey. */
      tocTitles: Shaped<Record<string, string>>
    }
  }
}
