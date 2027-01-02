import { batch as solidBatch, createSignal } from 'solid-js'
import { batch, Body, Mailbox, Summary } from '../../lib/api'
import { toast, setToasts, type Toast } from '../../lib/state'

export interface View { mailbox: string; flagged?: boolean; unread?: boolean; text?: string; title: string }

const PAGE = 50

export const [mailboxes, setMailboxes] = createSignal<Mailbox[]>([])
export const [view, setView] = createSignal<View>({ mailbox: 'INBOX', title: 'Entrada' })
export const [messages, setMessages] = createSignal<Summary[]>([])
export const [total, setTotal] = createSignal(0)
export const [loading, setLoading] = createSignal(false)
export const [selected, setSelected] = createSignal<Summary | null>(null)
export const [body, setBody] = createSignal<Body | null>(null)
export const [bodyLoading, setBodyLoading] = createSignal(false)
/** True once the reader has the body of the open message on the screen (its frame has loaded it). */
export const [frameDrawn, setFrameDrawn] = createSignal(false)
export const [screen, setScreen] = createSignal<'mail' | 'settings'>('mail')
export const [drawer, setDrawer] = createSignal(false)

// Messages picked in the list, for actions on several at once. Kept by id;
// a message that leaves the list is no longer picked.
const [pickedIds, setPickedIds] = createSignal<ReadonlySet<number>>(new Set())
let anchor: number | null = null // the last message touched: where a Shift+click range starts

export const pickedMessages = () => messages().filter((m) => pickedIds().has(m.id))
/** The ids picked, among the messages on screen. */
export const picked = (): ReadonlySet<number> => new Set(pickedMessages().map((m) => m.id))

export function togglePick(id: number) {
  const next = new Set(picked())
  if (!next.delete(id)) next.add(id)
  setPickedIds(next)
  anchor = id
}

/** Adds everything from the last message touched to this one. */
export function pickRange(id: number) {
  const list = messages().map((m) => m.id)
  const from = anchor === null ? -1 : list.indexOf(anchor)
  const to = list.indexOf(id)
  const range = from < 0 ? [id] : list.slice(Math.min(from, to), Math.max(from, to) + 1)
  setPickedIds(new Set([...picked(), ...range]))
  anchor = id
}

export function pickOnly(id: number) {
  setPickedIds(new Set([id]))
  anchor = id
}

export function pickAll() {
  setPickedIds(new Set(messages().map((m) => m.id)))
}

export function clearPicked() {
  setPickedIds(new Set<number>())
  anchor = null
}

export const roleBox = (role: string) => mailboxes().find((m) => m.role === role)

export const ROLE_LABEL: Record<string, string> = {
  inbox: 'Entrada', drafts: 'Rascunhos', sent: 'Enviados', archive: 'Arquivo', junk: 'Spam', trash: 'Lixeira',
}
export const ROLE_ICON: Record<string, string> = {
  inbox: 'inbox', drafts: 'file', sent: 'send', archive: 'archive', junk: 'alert', trash: 'trash',
}

export async function loadMailboxes() {
  try {
    const r = await batch([['Mailbox/get', {}, 'm']])
    setMailboxes(r.m.list)
  } catch (e) {
    toast((e as Error).message, 'error')
  }
}

export async function loadMessages(append = false) {
  const v = view()
  setLoading(true)
  try {
    const position = append ? messages().length : 0
    const filter: Record<string, unknown> = {}
    if (v.flagged) filter.flagged = true
    if (v.unread) filter.unread = true
    if (v.text) filter.text = v.text
    const r = await batch([
      ['Email/query', { mailbox: v.mailbox, filter, position, limit: PAGE }, 'q'],
      ['Email/get', { mailbox: v.mailbox, '#ids': { resultOf: 'q', path: '/ids' } }, 'g'],
    ])
    if (view() !== v) return
    solidBatch(() => {
      setTotal(r.q.total)
      setMessages(append ? [...messages(), ...r.g.list] : r.g.list)
      const sel = selected()
      if (sel && !append) setSelected(r.g.list.find((m: Summary) => m.id === sel.id && m.mailbox === sel.mailbox) || sel)
    })
  } catch (e) {
    toast((e as Error).message, 'error')
  } finally {
    setLoading(false)
  }
}

export function openView(v: View) {
  solidBatch(() => {
    setView(v)
    clearPicked()
    setSelected(null)
    setBody(null)
    setMessages([])
    setScreen('mail')
    setDrawer(false)
  })
  loadMessages()
}

export async function openMessage(m: Summary, allowRemote = false) {
  setSelected(m)
  setBodyLoading(true)
  if (!allowRemote) setBody(null)
  try {
    const r = await batch([['Email/body', { mailbox: m.mailbox, id: m.id, allowRemote }, 'b']])
    if (selected()?.id !== m.id) return
    setBody(r.b)
    if (m.unread) {
      patchMessage(m.id, { unread: false })
      bumpUnread(m.mailbox, -1)
    }
  } catch (e) {
    toast((e as Error).message, 'error')
  } finally {
    setBodyLoading(false)
  }
}

export function closeMessage() {
  setSelected(null)
  setBody(null)
}

function patchMessage(id: number, patch: Partial<Summary>) {
  setMessages((l) => l.map((m) => (m.id === id ? { ...m, ...patch } : m)))
  const s = selected()
  if (s?.id === id) setSelected({ ...s, ...patch })
}

function bumpUnread(mailbox: string, delta: number) {
  setMailboxes((l) => l.map((b) => (b.id === mailbox ? { ...b, unread: Math.max(0, b.unread + delta) } : b)))
}

/** The messages by folder: the server changes one folder at a time. */
function byMailbox(list: Summary[]) {
  const groups = new Map<string, number[]>()
  for (const m of list) groups.set(m.mailbox, [...(groups.get(m.mailbox) ?? []), m.id])
  return [...groups]
}

/** One request with one change for each folder. Answers with what the server said for each. */
async function setMany(list: Summary[], change: Record<string, unknown>) {
  const groups = byMailbox(list)
  const r = await batch(groups.map(([mailbox, ids], i) => ['Email/set', { mailbox, ids, ...change }, `s${i}`]))
  return groups.map(([mailbox, ids], i) => ({ mailbox, ids, answer: r[`s${i}`] as unknown }))
}

// ---- undo ----
// The last action can be taken back for a few seconds: with the button of its
// notice, or with Ctrl/⌘+Z. Only the last one: a new action replaces it.

const UNDO_MS = 6000
interface Undo { run: () => Promise<void>; until: number; action?: Toast['action'] }
let last: Undo | null = null

export const canUndo = () => last !== null && Date.now() <= last.until

/** Forgets the action that could be undone, and takes its notice off the screen. */
export function forgetUndo() {
  const action = last?.action
  last = null
  if (action) setToasts((l) => l.filter((t) => t.action !== action))
}

/** Takes the last action back. Answers false when there is none, or it is too late. */
export async function undoLast(): Promise<boolean> {
  const u = canUndo() ? last : null
  forgetUndo()
  if (!u) return false
  await u.run()
  return true
}

/** Where the server says a group of messages went, when it says so for every one of them. */
function movedTo(count: number, answer: unknown): { mailbox: string; ids: number[] } | null {
  const moved = (answer as { moved?: unknown } | null)?.moved as { mailbox?: unknown; ids?: unknown } | null | undefined
  if (!moved) return null
  const { mailbox, ids } = moved
  if (typeof mailbox !== 'string' || !mailbox || !Array.isArray(ids) || ids.length !== count) return null
  if (!ids.every((id) => Number.isSafeInteger(id) && id > 0)) return null
  return { mailbox, ids }
}

/** Marks messages as read or favorite, or takes the mark off. */
export async function setFlagMany(list: Summary[], key: 'seen' | 'flagged', value: boolean, canBeUndone = true) {
  if (!list.length) return
  forgetUndo()
  const patch = key === 'seen' ? { unread: !value } : { flagged: value }
  const ids = new Set(list.map((m) => m.id))
  const changed = list.filter((m) => (key === 'seen' ? m.unread === value : m.flagged !== value))
  solidBatch(() => {
    if (key === 'seen') for (const m of changed) bumpUnread(m.mailbox, value ? -1 : 1)
    setMessages((l) => l.map((m) => (ids.has(m.id) ? { ...m, ...patch } : m)))
    const s = selected()
    if (s && ids.has(s.id)) setSelected({ ...s, ...patch })
  })
  try {
    await setMany(list, { [key]: value })
    if (canBeUndone && changed.length) {
      // Back to what each one was: only the ones this action changed.
      const now = changed.map((m) => ({ ...m, ...patch }))
      last = { until: Date.now() + UNDO_MS, run: () => setFlagMany(now, key, !value, false) }
    }
  } catch (e) {
    toast((e as Error).message, 'error')
    loadMessages()
  }
}

export const setFlag = (m: Summary, key: 'seen' | 'flagged', value: boolean) => setFlagMany([m], key, value)

/** Takes messages out of the list; if the open one is among them, opens the nearest that stays. */
function dropFromList(gone: Summary[]) {
  const ids = new Set(gone.map((m) => m.id))
  const list = messages()
  const open = selected()
  solidBatch(() => {
    setMessages(list.filter((m) => !ids.has(m.id)))
    setTotal((t) => Math.max(0, t - gone.length))
  })
  if (!open || !ids.has(open.id)) return
  const i = list.findIndex((m) => m.id === open.id)
  const next = list.slice(i + 1).find((m) => !ids.has(m.id)) || list.slice(0, Math.max(i, 0)).reverse().find((m) => !ids.has(m.id))
  if (next && window.innerWidth > 900) openMessage(next)
  else closeMessage()
}

/** Moves messages to a folder, or to the folder of a role, or deletes them with the role "destroy". */
export async function moveMany(list: Summary[], to: string | { mailbox: string }, label: string) {
  if (!list.length) return
  forgetUndo()
  dropFromList(list)
  try {
    const done = await setMany(list, typeof to !== 'string' ? { moveTo: to.mailbox } : to === 'destroy' ? { destroy: true } : { moveToRole: to })
    // The way back: from where each group is now, with the ids it has there, to where it came from.
    // Without those ids for every message (a permanent delete, or a mail server that does not tell them) there is none.
    const back = done.map((g) => ({ to: g.mailbox, from: movedTo(g.ids.length, g.answer) }))
    if (back.every((b) => b.from)) {
      const action = { label: 'Desfazer', run: () => void undoLast() }
      last = { until: Date.now() + UNDO_MS, action, run: () => moveBack(back.map((b) => ({ mailbox: b.from!.mailbox, ids: b.from!.ids, moveTo: b.to }))) }
      toast(label, 'info', action, UNDO_MS)
    } else toast(label)
    loadMailboxes()
  } catch (e) {
    toast((e as Error).message, 'error')
    loadMessages()
  }
}

async function moveBack(calls: { mailbox: string; ids: number[]; moveTo: string }[]) {
  try {
    await batch(calls.map((c, i) => ['Email/set', c, `u${i}`]))
    toast('Ação desfeita')
  } catch (e) {
    toast((e as Error).message, 'error')
  }
  // Back in their folder the messages have new ids: the list is read again.
  await Promise.all([loadMessages(), loadMailboxes()])
}

export const moveTo = (m: Summary, role: string, label: string) => moveMany([m], role, label)

// ---- whole folders ----
// Neither can be undone: they take the place of an action that could be.

/** Marks every message of a folder as read: the ones on the screen and the ones not loaded. */
export async function markAllRead(mailbox: string) {
  forgetUndo()
  solidBatch(() => {
    setMailboxes((l) => l.map((b) => (b.id === mailbox ? { ...b, unread: 0 } : b)))
    setMessages((l) => l.map((m) => (m.mailbox === mailbox && m.unread ? { ...m, unread: false } : m)))
    const s = selected()
    if (s && s.mailbox === mailbox && s.unread) setSelected({ ...s, unread: false })
  })
  try {
    await batch([['Mailbox/markAllRead', { mailbox }, 'r']])
    toast('Todas as mensagens marcadas como lidas')
    // A list of unread messages only has none left to show.
    if (view().mailbox === mailbox && view().unread) loadMessages()
  } catch (e) {
    toast((e as Error).message, 'error')
    loadMessages()
    loadMailboxes()
  }
}

/** Deletes, for good, every message of the Trash or of the Spam folder. Nothing changes on the screen before the server says it is done. */
export async function emptyMailbox(mailbox: string, done: string) {
  forgetUndo()
  try {
    await batch([['Mailbox/empty', { mailbox }, 'e']])
    solidBatch(() => {
      setMailboxes((l) => l.map((b) => (b.id === mailbox ? { ...b, total: 0, unread: 0 } : b)))
      if (view().mailbox !== mailbox) return
      setMessages([])
      setTotal(0)
      clearPicked()
      closeMessage()
    })
    toast(done)
  } catch (e) {
    toast((e as Error).message, 'error')
    loadMessages()
    loadMailboxes()
  }
}
