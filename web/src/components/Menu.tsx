import { createSignal, createUniqueId, For, onCleanup, onMount, Show } from 'solid-js'
import Icon from './Icon'

// The context menu of the app: for messages, folders and the "more" buttons.
// One menu at a time, with one level of submenus. It follows the ARIA menu
// pattern: arrows walk, Home and End jump, a letter goes to the next action
// that starts with it, Enter chooses, Esc closes and the focus goes back to
// where it was.

export interface MenuItem {
  id: string
  label: string
  icon?: string
  /** Shown next to the label. The menu does not listen for it: the page does. */
  shortcut?: string
  /** Shown but not chosen; `hint` says why. */
  disabled?: boolean
  hint?: string
  /** The action destroys something. */
  danger?: boolean
  /** A submenu. An item with one has no action of its own. */
  items?: MenuItem[]
  run?: () => void
}
export type MenuEntry = MenuItem | 'separator'

export interface MenuRequest {
  /** The pointer position, or the element the menu is for when it is opened from the keyboard. */
  at: { x: number; y: number } | HTMLElement
  /** What the menu is, for screen readers. */
  label: string
  /** Shown at the top, as "3 mensagens". */
  title?: string
  entries: MenuEntry[]
}

interface OpenMenu extends MenuRequest { opener: HTMLElement | null }

const [current, setCurrent] = createSignal<OpenMenu | null>(null)

/** True while a menu is on screen. */
export const menuOpen = () => current() !== null

/** Closes the menu and gives the focus back to where it was. */
export function closeMenu() {
  const m = current()
  if (!m) return
  setCurrent(null)
  if (m.opener?.isConnected) m.opener.focus()
}

export function openMenu(req: MenuRequest) {
  closeMenu() // first, so the focus is back on the page before it is recorded
  const active = document.activeElement
  const opener = req.at instanceof HTMLElement ? req.at : active instanceof HTMLElement ? active : null
  setCurrent({ ...req, opener })
}

const MARGIN = 8

function fit(at: number, size: number, room: number) {
  if (at + size + MARGIN <= room) return at
  if (at - size >= MARGIN) return at - size // the other side of the pointer
  return Math.max(MARGIN, Math.min(at, room - size - MARGIN)) // no room on either side: as near as it gets
}

/** Where a menu of w by h goes when opened at x, y, so that it stays on screen. */
export function placeAt(x: number, y: number, w: number, h: number, vw: number, vh: number) {
  return { left: fit(x, w, vw), top: fit(y, h, vh) }
}

/** Where a submenu of w by h goes: beside its parent item, on the side that has room. */
export function placeBeside(parent: { left: number; right: number; top: number }, w: number, h: number, vw: number, vh: number) {
  const overlap = 4
  const right = parent.right - overlap
  const left = right + w + MARGIN <= vw ? right : Math.max(MARGIN, parent.left - w + overlap)
  const top = Math.max(MARGIN, Math.min(parent.top - overlap, vh - h - MARGIN))
  return { left, top }
}

const px = (p: { left: number; top: number }) => ({ left: `${p.left}px`, top: `${p.top}px` })

function Root(props: { m: OpenMenu }) {
  const m = props.m
  const [sub, setSub] = createSignal<MenuItem | null>(null)
  const [pos, setPos] = createSignal({ left: 0, top: 0 })
  const [subPos, setSubPos] = createSignal({ left: 0, top: 0 })
  let rootEl!: HTMLDivElement
  let subEl: HTMLDivElement | undefined
  // Where the pointer was last seen. A menu can appear under a pointer that is
  // resting on the page, and the browser then reports it over an action though
  // nobody moved it. Only a pointer that changes place is followed.
  let pointer: { x: number; y: number } | undefined
  const pointerMoved = (e: MouseEvent) => {
    const moved = !!pointer && (pointer.x !== e.screenX || pointer.y !== e.screenY)
    pointer = { x: e.screenX, y: e.screenY }
    return moved
  }

  const itemsOf = (list: HTMLElement) => Array.from(list.children).filter((c): c is HTMLElement => c.getAttribute('role') === 'menuitem')
  const elementOf = (it: MenuItem) => itemsOf(rootEl).find((el) => el.dataset.id === it.id)
  const inside = (t: EventTarget | null) => t instanceof Node && (rootEl.contains(t) || !!subEl?.contains(t))

  const openSub = (it: MenuItem, focus: boolean) => {
    if (sub() !== it) {
      setSub(it) // draws the submenu now, so it can be measured and focused
      const parent = elementOf(it)
      if (parent && subEl) {
        const size = subEl.getBoundingClientRect()
        setSubPos(placeBeside(parent.getBoundingClientRect(), size.width, size.height, window.innerWidth, window.innerHeight))
      }
    }
    if (focus && subEl) itemsOf(subEl)[0]?.focus()
  }
  const closeSub = () => {
    const it = sub()
    if (!it) return
    setSub(null)
    elementOf(it)?.focus()
  }
  const choose = (it: MenuItem) => {
    if (it.disabled) return
    if (it.items) return openSub(it, true)
    closeMenu()
    it.run?.()
  }

  const onKey = (e: KeyboardEvent) => {
    e.stopPropagation() // the menu has the keyboard: page shortcuts must not run behind it
    const active = document.activeElement as HTMLElement | null
    const inSub = !!subEl && subEl.contains(active)
    const list = itemsOf(inSub ? subEl! : rootEl)
    const i = active ? list.indexOf(active) : -1
    const go = (n: number) => list[(n + list.length) % list.length]?.focus()
    const item = () => (inSub ? sub()!.items! : m.entries).find((x): x is MenuItem => x !== 'separator' && x.id === active?.dataset.id)
    let handled = true
    if (e.key === 'ArrowDown') go(i + 1)
    else if (e.key === 'ArrowUp') go(i < 0 ? -1 : i - 1)
    else if (e.key === 'Home') go(0)
    else if (e.key === 'End') go(-1)
    else if (e.key === 'ArrowRight') {
      const it = item()
      if (!inSub && it?.items && !it.disabled) openSub(it, true)
    } else if (e.key === 'ArrowLeft') {
      if (inSub) closeSub()
    } else if (e.key === 'Escape') {
      if (inSub) closeSub()
      else closeMenu()
    } else if (e.key === 'Tab') closeMenu()
    else if (e.key === 'Enter' || e.key === ' ') {
      const it = item()
      if (it) choose(it)
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const letter = e.key.toLowerCase()
      for (let n = 1; n <= list.length; n++) {
        const el = list[(Math.max(i, 0) + n) % list.length]
        if (el.textContent?.toLowerCase().startsWith(letter)) {
          el.focus()
          break
        }
      }
    } else handled = false
    if (handled) e.preventDefault()
  }
  const away = (e: Event) => {
    if (!inside(e.target)) closeMenu()
  }

  onMount(() => {
    const size = rootEl.getBoundingClientRect()
    const at = m.at instanceof HTMLElement ? m.at.getBoundingClientRect() : null
    setPos(placeAt(at ? at.left + 24 : (m.at as { x: number }).x, at ? at.bottom : (m.at as { y: number }).y, size.width, size.height, window.innerWidth, window.innerHeight))
    itemsOf(rootEl)[0]?.focus()
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('mousedown', away, true)
    document.addEventListener('contextmenu', away, true)
    document.addEventListener('scroll', away, true)
    window.addEventListener('resize', closeMenu)
    window.addEventListener('blur', closeMenu)
  })
  onCleanup(() => {
    document.removeEventListener('keydown', onKey, true)
    document.removeEventListener('mousedown', away, true)
    document.removeEventListener('contextmenu', away, true)
    document.removeEventListener('scroll', away, true)
    window.removeEventListener('resize', closeMenu)
    window.removeEventListener('blur', closeMenu)
  })

  const Entries = (p: { entries: MenuEntry[]; root: boolean }) => (
    <For each={p.entries}>
      {(it) => {
        if (it === 'separator') return <div class="ctx-sep" role="separator" />
        const hintId = createUniqueId()
        const over = (e: MouseEvent) => {
          if (!pointerMoved(e)) return
          ;(e.currentTarget as HTMLElement).focus()
          if (!p.root) return
          if (it.items && !it.disabled) openSub(it, false)
          else setSub(null)
        }
        return (
          <>
            <button
              type="button" role="menuitem" tabIndex={-1} class="ctx-item" classList={{ danger: !!it.danger }} data-id={it.id}
              aria-disabled={it.disabled ? 'true' : undefined} aria-keyshortcuts={it.shortcut}
              aria-haspopup={it.items ? 'menu' : undefined} aria-expanded={it.items ? (sub() === it ? 'true' : 'false') : undefined}
              title={it.disabled ? it.hint : undefined} aria-describedby={it.disabled && it.hint ? hintId : undefined}
              onClick={() => choose(it)} onMouseMove={over}
            >
              <Show when={it.icon} fallback={<span class="ctx-icon" />}><Icon name={it.icon!} size={16} class="ctx-icon" /></Show>
              <span class="ctx-label">{it.label}</span>
              <Show when={it.shortcut}><kbd aria-hidden="true">{it.shortcut}</kbd></Show>
              <Show when={it.items}><Icon name="chevronRight" size={14} class="ctx-more" /></Show>
            </button>
            <Show when={it.disabled && it.hint}><span id={hintId} hidden>{it.hint}</span></Show>
          </>
        )
      }}
    </For>
  )

  return (
    <>
      <div ref={rootEl} class="ctx-menu" role="menu" aria-label={m.label} style={px(pos())} onContextMenu={(e) => e.preventDefault()}>
        <Show when={m.title}><div class="ctx-title" role="presentation">{m.title}</div></Show>
        <Entries entries={m.entries} root />
      </div>
      <Show when={sub()} keyed>
        {(it) => (
          <div ref={subEl} class="ctx-menu" role="menu" aria-label={it.label} style={px(subPos())} onContextMenu={(e) => e.preventDefault()}>
            <Entries entries={it.items!} root={false} />
          </div>
        )}
      </Show>
    </>
  )
}

/** Where the menu is drawn. Mounted once, at the top of the app. */
export function ContextMenus() {
  return <Show when={current()} keyed>{(m) => <Root m={m} />}</Show>
}
