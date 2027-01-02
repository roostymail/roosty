import { batch as solidBatch, createSignal } from 'solid-js'
import { batch, Body, Mailbox, Summary } from '../../lib/api'
import { toast } from '../../lib/state'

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

/** One request with one change for each folder. */
function setMany(list: Summary[], change: Record<string, unknown>) {
  return batch(byMailbox(list).map(([mailbox, ids], i) => ['Email/set', { mailbox, ids, ...change }, `s${i}`]))
}

/** Marks messages as read or favorite, or takes the mark off. */
export async function setFlagMany(list: Summary[], key: 'seen' | 'flagged', value: boolean) {
  if (!list.length) return
  const patch = key === 'seen' ? { unread: !value } : { flagged: value }
  const ids = new Set(list.map((m) => m.id))
  solidBatch(() => {
    if (key === 'seen') for (const m of list) if (m.unread === value) bumpUnread(m.mailbox, value ? -1 : 1)
    setMessages((l) => l.map((m) => (ids.has(m.id) ? { ...m, ...patch } : m)))
    const s = selected()
    if (s && ids.has(s.id)) setSelected({ ...s, ...patch })
  })
  try {
    await setMany(list, { [key]: value })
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
  dropFromList(list)
  try {
    await setMany(list, typeof to !== 'string' ? { moveTo: to.mailbox } : to === 'destroy' ? { destroy: true } : { moveToRole: to })
    toast(label)
    loadMailboxes()
  } catch (e) {
    toast((e as Error).message, 'error')
    loadMessages()
  }
}

export const moveTo = (m: Summary, role: string, label: string) => moveMany([m], role, label)
