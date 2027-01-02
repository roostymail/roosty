import { fireEvent, render, screen } from '@solidjs/testing-library'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeMenu, ContextMenus, menuOpen, openMenu, placeAt, placeBeside, type MenuEntry } from './Menu'

const ran: string[] = []
const run = (id: string) => () => void ran.push(id)

/** A menu like the one of a message: actions, a disabled one, a submenu, a destructive one. */
const entries = (): MenuEntry[] => [
  { id: 'open', label: 'Abrir', shortcut: 'Enter', run: run('open') },
  { id: 'reply', label: 'Responder', shortcut: 'r', disabled: true, hint: 'Só para uma mensagem', run: run('reply') },
  'separator',
  { id: 'archive', label: 'Arquivar', icon: 'archive', shortcut: 'e', run: run('archive') },
  { id: 'move', label: 'Mover para', items: [
    { id: 'move-projetos', label: 'Projetos', run: run('move-projetos') },
    { id: 'move-clientes', label: 'Clientes', run: run('move-clientes') },
  ] },
  'separator',
  { id: 'delete', label: 'Excluir', shortcut: '#', danger: true, run: run('delete') },
]

/** The page under the menu: a message row that had the focus. */
function page() {
  const view = render(() => (
    <>
      <div id="row" tabIndex={0}>Mensagem</div>
      <button id="other">Outro</button>
      <ContextMenus />
    </>
  ))
  const row = view.container.querySelector('#row') as HTMLElement
  row.focus()
  return { ...view, row }
}
const show = (more: Partial<Parameters<typeof openMenu>[0]> = {}) => openMenu({ at: { x: 100, y: 100 }, label: 'Ações da mensagem', entries: entries(), ...more })
const menus = () => screen.queryAllByRole('menu')
const item = (name: string) => screen.getByRole('menuitem', { name: new RegExp('^' + name) })
const focused = () => document.activeElement?.textContent
const key = (k: string, more: Record<string, unknown> = {}) => fireEvent.keyDown(document.activeElement || document.body, { key: k, ...more })

beforeEach(() => {
  ran.length = 0
})
afterEach(() => closeMenu())

describe('context menu', () => {
  it('opens as a labelled menu with the focus on its first action', () => {
    page()
    expect(menuOpen()).toBe(false)
    show()
    expect(menuOpen()).toBe(true)
    expect(menus()).toHaveLength(1)
    expect(menus()[0].getAttribute('aria-label')).toBe('Ações da mensagem')
    expect(screen.getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['AbrirEnter', 'Responderr', 'Arquivare', 'Mover para', 'Excluir#'])
    expect(screen.getAllByRole('separator')).toHaveLength(2)
    expect(document.activeElement).toBe(item('Abrir'))
  })

  it('says what an action is: its shortcut, that it is disabled and why, that it opens another menu, that it destroys', () => {
    page()
    show()
    expect(item('Arquivar').querySelector('kbd')!.textContent).toBe('e')
    expect(item('Arquivar').getAttribute('aria-keyshortcuts')).toBe('e')
    expect(item('Arquivar').querySelector('svg')).not.toBeNull()
    const reply = item('Responder')
    expect(reply.getAttribute('aria-disabled')).toBe('true')
    expect(reply.title).toBe('Só para uma mensagem')
    expect(document.getElementById(reply.getAttribute('aria-describedby')!)!.textContent).toBe('Só para uma mensagem')
    expect(item('Abrir').hasAttribute('aria-disabled')).toBe(false)
    expect([item('Mover para').getAttribute('aria-haspopup'), item('Mover para').getAttribute('aria-expanded')]).toEqual(['menu', 'false'])
    expect(item('Abrir').hasAttribute('aria-haspopup')).toBe(false)
    expect(item('Excluir').classList.contains('danger')).toBe(true)
  })

  it('shows a title when the actions are for several messages', () => {
    page()
    show({ title: '3 mensagens' })
    expect(menus()[0].querySelector('.ctx-title')!.textContent).toBe('3 mensagens')
    expect(screen.getAllByRole('menuitem')).toHaveLength(5)
  })

  it('shows labels as text', () => {
    page()
    show({ title: '<b>x</b>', entries: [{ id: 'a', label: '<img src=x onerror=steal()>Pasta', run: run('a') }] })
    expect(menus()[0].querySelector('img, b')).toBeNull()
    expect(screen.getByRole('menuitem').textContent).toBe('<img src=x onerror=steal()>Pasta')
  })

  it('the arrows walk through the actions and go around at the ends', () => {
    page()
    show()
    key('ArrowDown')
    expect(focused()).toBe('Responderr')
    key('ArrowDown'); key('ArrowDown'); key('ArrowDown')
    expect(focused()).toBe('Excluir#')
    key('ArrowDown')
    expect(focused()).toBe('AbrirEnter')
    key('ArrowUp')
    expect(focused()).toBe('Excluir#')
    key('Home')
    expect(focused()).toBe('AbrirEnter')
    key('End')
    expect(focused()).toBe('Excluir#')
  })

  it('a letter goes to the next action that starts with it', () => {
    page()
    show()
    key('m')
    expect(focused()).toBe('Mover para')
    key('a')
    expect(focused()).toBe('AbrirEnter')
    key('a')
    expect(focused()).toBe('Arquivare')
    key('z')
    expect(focused()).toBe('Arquivare')
  })

  it('choosing an action closes the menu, gives the focus back and runs it once', () => {
    const { row } = page()
    show()
    fireEvent.click(item('Arquivar'))
    expect(ran).toEqual(['archive'])
    expect(menus()).toHaveLength(0)
    expect(menuOpen()).toBe(false)
    expect(document.activeElement).toBe(row)
  })

  it('the focus is already back when the action runs, so it can open something of its own', () => {
    const { row } = page()
    let at: Element | null = null
    show({ entries: [{ id: 'a', label: 'Renomear', run: () => { at = document.activeElement } }] })
    fireEvent.click(item('Renomear'))
    expect(at).toBe(row)
  })

  it('a disabled action does nothing and leaves the menu open', () => {
    page()
    show()
    fireEvent.click(item('Responder'))
    expect(ran).toEqual([])
    expect(menus()).toHaveLength(1)
  })

  it.each([['Escape'], ['Tab']])('%s closes it and gives the focus back', (k) => {
    const { row } = page()
    show()
    key('ArrowDown')
    key(k)
    expect(menus()).toHaveLength(0)
    expect(document.activeElement).toBe(row)
    expect(ran).toEqual([])
  })

  it('gives the focus back to the element it was opened for, when one is given', () => {
    const { container } = page()
    const other = container.querySelector('#other') as HTMLElement
    show({ at: other })
    key('Escape')
    expect(document.activeElement).toBe(other)
  })

  it('closes on a click outside, on scrolling and when the window changes', () => {
    const { row } = page()
    for (const away of [
      () => fireEvent.mouseDown(row),
      () => fireEvent.scroll(document),
      () => fireEvent(window, new Event('resize')),
      () => fireEvent(window, new Event('blur')),
      () => fireEvent.contextMenu(row),
    ]) {
      show()
      expect(menus()).toHaveLength(1)
      away()
      expect(menus()).toHaveLength(0)
    }
    expect(ran).toEqual([])
  })

  it('stays open on a press inside it', () => {
    page()
    show()
    fireEvent.mouseDown(item('Responder'))
    fireEvent.mouseDown(menus()[0])
    expect(menus()).toHaveLength(1)
  })

  it('a new menu replaces the one that was open', () => {
    const { row } = page()
    show()
    show({ label: 'Ações da pasta', entries: [{ id: 'read', label: 'Marcar todas como lidas', run: run('read') }] })
    expect(menus()).toHaveLength(1)
    expect(menus()[0].getAttribute('aria-label')).toBe('Ações da pasta')
    expect(document.activeElement).toBe(item('Marcar todas'))
    key('Escape')
    expect(document.activeElement).toBe(row) // back on the page, not on the menu that is gone
  })

  it('keys do not reach the shortcuts of the page while it is open', () => {
    page()
    const heard: string[] = []
    const listen = (e: KeyboardEvent) => void heard.push(e.key)
    document.addEventListener('keydown', listen)
    show()
    for (const k of ['e', '#', 'ArrowDown', 'r', 'Escape']) key(k)
    key('e')
    document.removeEventListener('keydown', listen)
    expect(heard).toEqual(['e'])
  })
})

describe('context menu: submenu', () => {
  const sub = () => menus()[1]

  it('opens with the right arrow, focused on its first action, and says so on its parent', () => {
    page()
    show()
    item('Mover para').focus()
    key('ArrowRight')
    expect(menus()).toHaveLength(2)
    expect(sub().getAttribute('aria-label')).toBe('Mover para')
    expect(item('Mover para').getAttribute('aria-expanded')).toBe('true')
    expect(focused()).toBe('Projetos')
    key('ArrowDown'); key('ArrowDown')
    expect(focused()).toBe('Projetos') // goes around inside the submenu, not into the parent
  })

  it('Enter and a click open it too', () => {
    page()
    show()
    item('Mover para').focus()
    key('Enter')
    fireEvent.click(item('Mover para'))
    expect(menus()).toHaveLength(2)
    expect(ran).toEqual([])
  })

  it('the left arrow and Escape close only the submenu and go back to its parent', () => {
    page()
    for (const k of ['ArrowLeft', 'Escape']) {
      show()
      item('Mover para').focus()
      key('ArrowRight')
      key(k)
      expect(menus()).toHaveLength(1)
      expect(focused()).toBe('Mover para')
      expect(item('Mover para').getAttribute('aria-expanded')).toBe('false')
    }
  })

  it('the right arrow does nothing on an action without a submenu, nor the left one on the main menu', () => {
    page()
    show()
    key('ArrowRight')
    key('ArrowLeft')
    expect(menus()).toHaveLength(1)
    expect(focused()).toBe('AbrirEnter')
  })

  it('choosing inside it closes everything and runs the action', () => {
    const { row } = page()
    show()
    item('Mover para').focus()
    key('ArrowRight')
    fireEvent.click(item('Clientes'))
    expect(ran).toEqual(['move-clientes'])
    expect(menus()).toHaveLength(0)
    expect(document.activeElement).toBe(row)
  })

  /** Moves the pointer onto an element, as a hand does: it arrives from somewhere else. */
  let where = 0
  const point = (el: HTMLElement) => {
    fireEvent.mouseMove(el, { screenX: ++where, screenY: 40 })
    fireEvent.mouseMove(el, { screenX: ++where, screenY: 40 })
  }

  it('opens under the pointer and closes when the pointer goes to another action', () => {
    page()
    show()
    point(item('Mover para'))
    expect(menus()).toHaveLength(2)
    expect(document.activeElement).toBe(item('Mover para')) // the pointer does not steal the focus into the submenu
    point(item('Projetos'))
    expect(menus()).toHaveLength(2)
    point(item('Arquivar'))
    expect(menus()).toHaveLength(1)
    expect(document.activeElement).toBe(item('Arquivar'))
  })

  // A menu opened by the keyboard can appear under a pointer that is resting
  // on the page. The browser then reports the pointer "over" an action though
  // nobody moved it: that must not take the place the keyboard has.
  it('a pointer that is standing still where the menu appears does not move the focus', () => {
    page()
    show()
    const first = document.activeElement
    const resting = { screenX: 300, screenY: 350 }
    fireEvent.mouseEnter(item('Arquivar'), resting)
    fireEvent.mouseOver(item('Arquivar'), resting)
    fireEvent.mouseMove(item('Arquivar'), resting)
    expect(document.activeElement).toBe(first)
    key('ArrowDown')
    const second = document.activeElement
    expect(second).not.toBe(first)
    fireEvent.mouseMove(item('Arquivar'), resting) // reported again after the page is drawn again
    fireEvent.mouseMove(item('Mover para'), resting)
    expect(document.activeElement).toBe(second)
    expect(menus()).toHaveLength(1)
    // once the hand moves, the pointer is followed
    fireEvent.mouseMove(item('Arquivar'), { screenX: 301, screenY: 350 })
    expect(document.activeElement).toBe(item('Arquivar'))
  })
})

describe('context menu: position', () => {
  const screenSize = [1280, 800] as const

  it('opens at the pointer when there is room', () => {
    expect(placeAt(100, 120, 240, 300, ...screenSize)).toEqual({ left: 100, top: 120 })
  })

  it('turns to the left and upwards near the edges, and never leaves the screen', () => {
    expect(placeAt(1200, 120, 240, 300, ...screenSize)).toEqual({ left: 960, top: 120 })
    expect(placeAt(100, 700, 240, 300, ...screenSize)).toEqual({ left: 100, top: 400 })
    expect(placeAt(1270, 795, 240, 300, ...screenSize)).toEqual({ left: 1030, top: 495 })
    // on a small screen there is no room on either side: it is pinned to the margin
    expect(placeAt(150, 200, 240, 300, 320, 400)).toEqual({ left: 72, top: 92 })
    expect(placeAt(5, 5, 400, 500, 320, 400)).toEqual({ left: 8, top: 8 })
  })

  it('puts a submenu beside its parent, on the side that has room', () => {
    const parent = { left: 100, right: 340, top: 300 }
    expect(placeBeside(parent, 200, 150, ...screenSize)).toEqual({ left: 336, top: 296 })
    expect(placeBeside({ left: 1000, right: 1240, top: 300 }, 200, 150, ...screenSize)).toEqual({ left: 804, top: 296 })
    expect(placeBeside({ ...parent, top: 760 }, 200, 150, ...screenSize)).toEqual({ left: 336, top: 642 })
  })

  it('places the menu with its real size', () => {
    page()
    vi.stubGlobal('innerWidth', 1280)
    vi.stubGlobal('innerHeight', 800)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 240, height: 300, left: 0, top: 0, right: 240, bottom: 300, x: 0, y: 0, toJSON: () => ({}) })
    show({ at: { x: 1270, y: 795 } })
    expect([menus()[0].style.left, menus()[0].style.top]).toEqual(['1030px', '495px'])
  })

  it('opens below the element when it is opened from the keyboard', () => {
    const { row } = page()
    vi.stubGlobal('innerWidth', 1280)
    vi.stubGlobal('innerHeight', 800)
    vi.spyOn(row, 'getBoundingClientRect').mockReturnValue({ width: 400, height: 60, left: 260, top: 140, right: 660, bottom: 200, x: 260, y: 140, toJSON: () => ({}) })
    show({ at: row })
    expect([menus()[0].style.left, menus()[0].style.top]).toEqual(['284px', '200px'])
  })
})
