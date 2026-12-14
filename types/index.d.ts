export type Bookmark = {
  id: string
  title: string
  text: string
  note: string
  folder: string | null
  isStarred: boolean
  sessionId: string
  project: string
  requestId: string | null
  createdAt: number
}

/** '' = all, '★' = starred, otherwise a folder name. */
export type View = {
  query: string
  filter: string
  openId: string | null
  editing: 'note' | 'move' | 'title' | 'delete' | null
  isAddingFolder: boolean
}

declare module 'claude-code' {
  interface PluginState {
    'chat-manager': {
      bookmarks: Shaped<Bookmark[]>
      folders: Shaped<string[]>
      view: Shaped<View>
    }
  }
}
