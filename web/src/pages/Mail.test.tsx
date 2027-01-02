import { fireEvent, render, screen, within } from '@solidjs/testing-library'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Dialogs } from '../components/Dialog'
import { ContextMenus } from '../components/Menu'
import { setBrand, setMe, setToasts, toasts } from '../lib/state'
import { allBoxes, bodyOf, boxes, summary } from '../test/data'
import { fakeServer, settle, type FakeServer } from '../test/server'
import MailApp from './Mail'
import { setComposer } from './mail/Composer'
import { clearPicked, forgetUndo, picked, selected, setBody, setDrawer, setMailboxes, setMessages, setScreen, setSelected, setTotal, setView, view } from './mail/store'

class EventSourceStub {
  addEventListener() {}
  close() {}
}

/** The whole mail screen, signed in, with three messages in the inbox. */
async function app(): Promise<{ srv: FakeServer; container: HTMLElement }> {
  const all = [summary(3), summary(2), summary(1)]
  const list = boxes()
  const srv = fakeServer({
    'Mailbox/get': () => ({ list: [...list] }),
    'Mailbox/create': (a) => { list.push({ id: a.name, name: a.name, total: 0, unread: 0 }); return { ok: true } },
    'Email/query': () => ({ ids: all.map((m) => m.id), total: all.length, position: 0 }),
    'Email/get': () => ({ list: all }),
    'Email/body': (a) => bodyOf(all.find((m) => m.id === a.id)!),
    'Email/set': () => ({ ok: true }),
  })
  srv.route('GET /api/me', () => ({ body: { email: 'marina@roosty.test', prefs: {} } }))
  const { container } = render(() => (
    <>
      <MailApp />
      <Dialogs />
      <ContextMenus />
    </>
  ))
  await settle()
  return { srv, container }
}
const said = () => toasts().map((t) => [t.text, t.kind])
const folders = (c: HTMLElement) => Array.from(c.querySelectorAll('.sidebar .nav')[1].querySelectorAll('.nav-item')).map((b) => b.textContent)

beforeEach(() => {
  vi.stubGlobal('EventSource', EventSourceStub)
  setBrand(null)
  setMe(null)
  setView({ mailbox: 'INBOX', title: 'Entrada' })
  setMailboxes([])
  setMessages([])
  setTotal(0)
  setSelected(null)
  setBody(null)
  setComposer(null)
  setScreen('mail')
  setDrawer(false)
  setToasts([])
  clearPicked()
  forgetUndo()
  window.innerWidth = 1280
})

describe('Mail: new folder', () => {
  it('asks for the name in a dialog of the app, creates the folder and shows it', async () => {
    const ask = vi.spyOn(window, 'prompt')
    const { srv, container } = await app()
    expect(folders(container)).toEqual(['Projetos'])
    fireEvent.click(screen.getByLabelText('Nova pasta'))
    const name = screen.getByLabelText('Nome da pasta') as HTMLInputElement
    expect(screen.getByRole('dialog').textContent).toContain('Nova pasta')
    fireEvent.input(name, { target: { value: ' Clientes 2027 ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Criar' }))
    await settle()
    expect(ask).not.toHaveBeenCalled()
    expect(srv.argsOf('Mailbox/create')).toEqual([{ name: 'Clientes 2027' }])
    expect(folders(container)).toEqual(['Projetos', 'Clientes 2027'])
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('creates nothing when the user gives up', async () => {
    const { srv } = await app()
    fireEvent.click(screen.getByLabelText('Nova pasta'))
    fireEvent.input(screen.getByLabelText('Nome da pasta'), { target: { value: 'Clientes' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    await settle()
    expect(srv.argsOf('Mailbox/create')).toEqual([])
  })

  it('refuses a name that is too long or has control characters before asking the server', async () => {
    const { srv } = await app()
    fireEvent.click(screen.getByLabelText('Nova pasta'))
    for (const bad of ['a'.repeat(101), 'Clientes\u0000', 'Aba\taqui']) {
      fireEvent.input(screen.getByLabelText('Nome da pasta'), { target: { value: bad } })
      fireEvent.click(screen.getByRole('button', { name: 'Criar' }))
      expect(screen.getByRole('alert').textContent, JSON.stringify(bad)).toMatch(/^O nome /)
    }
    await settle()
    expect(srv.argsOf('Mailbox/create')).toEqual([])
  })

  it('says why when the server refuses the folder', async () => {
    const { srv, container } = await app()
    srv.on('Mailbox/create', () => { throw new Error('já existe uma pasta com este nome') })
    fireEvent.click(screen.getByLabelText('Nova pasta'))
    fireEvent.input(screen.getByLabelText('Nome da pasta'), { target: { value: 'Projetos' } })
    fireEvent.click(screen.getByRole('button', { name: 'Criar' }))
    await settle()
    expect(said()).toEqual([['já existe uma pasta com este nome', 'error']])
    expect(folders(container)).toEqual(['Projetos'])
  })
})

describe('Mail: shortcuts', () => {
  it('archive, delete and the others do not run behind an open dialog', async () => {
    const { srv, container } = await app()
    fireEvent.click(container.querySelector('.row')!)
    await settle()
    expect(selected()?.id).toBe(3)
    fireEvent.click(screen.getByLabelText('Nova pasta'))
    // the focus is on a button, not on the text field, so typing is not what stops the shortcut
    screen.getByRole('button', { name: 'Cancelar' }).focus()
    for (const k of ['e', '#', '!', 's', 'j', 'c']) fireEvent.keyDown(document.activeElement!, { key: k })
    await settle()
    expect(srv.argsOf('Email/set')).toEqual([])
    expect(selected()?.id).toBe(3)
    expect(screen.queryByLabelText('Escrever mensagem')).toBeNull()

    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    fireEvent.keyDown(document.body, { key: 'e' })
    await settle()
    expect(srv.argsOf('Email/set')).toEqual([{ mailbox: 'INBOX', ids: [3], moveToRole: 'archive' }])
  })
})

describe('Mail: context menu of a message', () => {
  const rows = (c: HTMLElement) => Array.from(c.querySelectorAll('.row')) as HTMLElement[]
  const menu = () => screen.queryByRole('menu')

  it('the right button opens the actions of that message at the pointer, without opening it', async () => {
    const { container } = await app()
    const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 200 })
    rows(container)[1].dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(true) // not the menu of the browser
    expect(menu()!.getAttribute('aria-label')).toBe('Ações da mensagem')
    expect([menu()!.style.left, menu()!.style.top]).toEqual(['300px', '200px'])
    expect(selected()).toBeNull()
    expect(screen.getAllByRole('menuitem').map((b) => b.querySelector('.ctx-label')!.textContent)).toContain('Arquivar')
  })

  it('an action chosen there goes to that message, not to the one that is open', async () => {
    const { srv, container } = await app()
    fireEvent.click(rows(container)[0])
    await settle()
    fireEvent.contextMenu(rows(container)[2])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Arquivar' }))
    await settle()
    expect(srv.argsOf('Email/set')).toEqual([{ mailbox: 'INBOX', ids: [1], moveToRole: 'archive' }])
    expect(selected()?.id).toBe(3)
    expect(menu()).toBeNull()
  })

  it.each([
    ['Shift+F10', { key: 'F10', shiftKey: true }],
    ['the Menu key', { key: 'ContextMenu' }],
  ])('%s opens it for the message that has the focus', async (_name, keys) => {
    const { container } = await app()
    const row = rows(container)[1]
    row.focus()
    fireEvent.keyDown(row, keys)
    expect(menu()).not.toBeNull()
    expect(selected()).toBeNull()
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    expect(menu()).toBeNull()
    expect(document.activeElement).toBe(row)
  })

  it('every message has a "more actions" button that opens it too', async () => {
    const { container } = await app()
    const more = rows(container)[1].querySelector('[aria-label="Mais ações"]') as HTMLElement
    expect(more.getAttribute('aria-haspopup')).toBe('menu')
    fireEvent.click(more)
    expect(menu()).not.toBeNull()
    expect(selected()).toBeNull()
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    expect(document.activeElement).toBe(more)
  })

  it('Enter on a button inside a message acts on the button, not on the message', async () => {
    const { container } = await app()
    const star = rows(container)[1].querySelector('[aria-label="Favorito"]') as HTMLElement
    star.focus()
    fireEvent.keyDown(star, { key: 'Enter' })
    fireEvent.keyDown(star, { key: 'F10', shiftKey: true })
    await settle()
    expect(selected()).toBeNull()
    expect(menu()).toBeNull()
    fireEvent.keyDown(rows(container)[1], { key: 'Enter' })
    await settle()
    expect(selected()?.id).toBe(2)
  })

  it('page shortcuts wait while the menu is open', async () => {
    const { srv, container } = await app()
    fireEvent.click(rows(container)[0])
    await settle()
    fireEvent.contextMenu(rows(container)[1])
    fireEvent.keyDown(document.activeElement!, { key: 'c' })
    fireEvent.keyDown(document.activeElement!, { key: '#' })
    await settle()
    expect(srv.argsOf('Email/set')).toEqual([])
    expect(screen.queryByLabelText('Escrever mensagem')).toBeNull()
  })
})

describe('Mail: the list keeps its place', () => {
  const rows = (c: HTMLElement) => Array.from(c.querySelectorAll('.row')) as HTMLElement[]

  it('a message that changes is the same line on screen, so the keyboard focus stays on it', async () => {
    const { container } = await app()
    const row = rows(container)[1]
    row.focus()
    fireEvent.keyDown(row, { key: 'F10', shiftKey: true })
    fireEvent.click(screen.getByRole('menuitem', { name: 'Adicionar aos favoritos' }))
    await settle()
    expect(rows(container)[1]).toBe(row)
    expect(document.activeElement).toBe(row)
    expect(row.querySelector('.star')!.classList.contains('on')).toBe(true)
  })

  it('the star keeps the focus when it is pressed', async () => {
    const { container } = await app()
    const star = rows(container)[0].querySelector('[aria-label="Favorito"]') as HTMLElement
    star.focus()
    fireEvent.click(star)
    await settle()
    expect(document.activeElement).toBe(star)
    expect(star.classList.contains('on')).toBe(true)
  })

  it('opening a message marks it as read on its own line, and the others are left alone', async () => {
    const { container } = await app()
    const before = rows(container)
    expect(before[0].classList.contains('unread')).toBe(true)
    fireEvent.click(before[0])
    await settle()
    expect(rows(container)).toEqual(before)
    expect(before[0].classList.contains('unread')).toBe(false)
    expect(before[0].getAttribute('aria-selected')).toBe('true')
  })

  it('a message that leaves the list takes only its own line away', async () => {
    const { container } = await app()
    const [a, b, c] = rows(container)
    fireEvent.contextMenu(b)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Arquivar' }))
    await settle()
    expect(rows(container)).toEqual([a, c])
  })
})

describe('Mail: shortcut help', () => {
  it('lists the way to open the actions of a message from the keyboard', async () => {
    await app()
    fireEvent.keyDown(document.body, { key: '?' })
    const help = screen.getByRole('dialog', { name: 'Atalhos de teclado' })
    expect(help.textContent).toContain('Shift+F10Ações da mensagem')
  })
})

describe('Mail: the sidebar keeps its place', () => {
  const item = (c: HTMLElement, name: string) => Array.from(c.querySelectorAll<HTMLElement>('.sidebar .nav-item')).find((b) => b.querySelector('.grow')!.textContent === name)!

  it('a folder is the same button when the server sends the folders again, with the new count and the focus', async () => {
    const { container } = await app()
    const names = ['Entrada', 'Favoritos', 'Rascunhos', 'Arquivo', 'Projetos']
    const before = names.map((n) => item(container, n))
    expect(before.every(Boolean)).toBe(true)
    before[0].focus()
    setMailboxes(boxes().map((b) => (b.id === 'INBOX' ? { ...b, unread: 7 } : b.id === 'Projetos' ? { ...b, unread: 3 } : b)))
    expect(names.map((n) => item(container, n))).toEqual(before)
    expect(document.activeElement).toBe(before[0])
    expect(before[0].querySelector('.count')!.textContent).toBe('7')
    expect(before[4].querySelector('.count')!.textContent).toBe('3')
  })

  it('a new folder gets its button and the others stay', async () => {
    const { container } = await app()
    const inbox = item(container, 'Entrada')
    const projetos = item(container, 'Projetos')
    setMailboxes([...boxes(), { id: 'Clientes', name: 'Clientes', total: 0, unread: 0 }])
    expect(item(container, 'Clientes')).toBeTruthy()
    expect([item(container, 'Entrada'), item(container, 'Projetos')]).toEqual([inbox, projetos])
    setMailboxes(boxes().filter((b) => b.id !== 'Projetos'))
    expect(item(container, 'Projetos')).toBeUndefined()
    expect(item(container, 'Clientes')).toBeUndefined()
    expect(item(container, 'Entrada')).toBe(inbox)
  })

  it('a folder still opens after the folders were sent again', async () => {
    const { container } = await app()
    const projetos = item(container, 'Projetos')
    setMailboxes(boxes())
    fireEvent.click(projetos)
    await settle()
    expect(container.querySelector('.list-head h2')!.textContent).toBe('Projetos')
    expect(projetos.classList.contains('active')).toBe(true)
  })
})

describe('Mail: deleting', () => {
  it('the # shortcut sends the open message to the Trash', async () => {
    const { srv, container } = await app()
    fireEvent.click(container.querySelector('.row')!)
    await settle()
    fireEvent.keyDown(document.body, { key: '#' })
    await settle()
    expect(srv.argsOf('Email/set')).toEqual([{ mailbox: 'INBOX', ids: [3], destroy: true }])
    expect(said()).toEqual([['Movida para a Lixeira', 'info']])
  })
})

describe('Mail: picking several messages', () => {
  const rows = (c: HTMLElement) => Array.from(c.querySelectorAll('.row')) as HTMLElement[]
  const box = (row: HTMLElement) => row.querySelector('input[type=checkbox]') as HTMLInputElement
  const got = () => [...picked()].sort((a, b) => b - a)
  const all = () => screen.getByLabelText('Selecionar todas') as HTMLInputElement
  const bar = () => screen.queryByRole('toolbar', { name: 'Ações para as mensagens selecionadas' })

  it('every message has a checkbox that picks it without opening it', async () => {
    const { container } = await app()
    const row = rows(container)[1]
    expect(box(row).getAttribute('aria-label')).toBe('Selecionar: Assunto 2')
    expect(bar()).toBeNull()
    fireEvent.click(box(row))
    await settle()
    expect(got()).toEqual([2])
    expect(selected()).toBeNull()
    expect(box(row).checked).toBe(true)
    expect(row.classList.contains('picked')).toBe(true)
    expect(row.getAttribute('aria-selected')).toBe('true')
    expect(rows(container)[0].getAttribute('aria-selected')).toBe('false')
    expect(container.querySelector('[role=listbox]')!.getAttribute('aria-multiselectable')).toBe('true')
    expect(bar()!.textContent).toContain('1 selecionada')
    fireEvent.click(box(row))
    expect(got()).toEqual([])
    expect(bar()).toBeNull()
  })

  it('Ctrl+click and ⌘+click add and remove, Shift+click takes the range, and none of them opens a message', async () => {
    const { srv, container } = await app()
    const [a, b, c] = rows(container)
    fireEvent.click(a, { ctrlKey: true })
    fireEvent.click(c, { metaKey: true })
    expect(got()).toEqual([3, 1])
    fireEvent.click(c, { ctrlKey: true })
    expect(got()).toEqual([3])
    fireEvent.click(a, { metaKey: true })
    fireEvent.click(a, { metaKey: true })
    fireEvent.click(c, { shiftKey: true })
    expect(got()).toEqual([3, 2, 1])
    expect(bar()!.textContent).toContain('3 selecionadas')
    await settle()
    expect(selected()).toBeNull()
    expect(srv.argsOf('Email/body')).toEqual([])
    expect(b.classList.contains('picked')).toBe(true)
  })

  it('Shift+click on a checkbox takes the range too', async () => {
    const { container } = await app()
    const [a, , c] = rows(container)
    fireEvent.click(box(a))
    fireEvent.click(box(c), { shiftKey: true })
    expect(got()).toEqual([3, 2, 1])
  })

  it('a plain click opens the message and lets the selection go', async () => {
    const { container } = await app()
    const [a, b] = rows(container)
    fireEvent.click(box(a))
    fireEvent.click(b)
    await settle()
    expect(selected()?.id).toBe(2)
    expect(got()).toEqual([])
  })

  it('"select all" takes every message, shows a partial state, and lets go of all', async () => {
    const { container } = await app()
    expect(all().checked).toBe(false)
    fireEvent.click(box(rows(container)[0]))
    expect([all().checked, all().indeterminate]).toEqual([false, true])
    const el = all()
    el.focus()
    fireEvent.click(el)
    expect(got()).toEqual([3, 2, 1])
    expect([all().checked, all().indeterminate]).toEqual([true, false])
    fireEvent.click(all())
    expect(all()).toBe(el) // the same checkbox with and without a selection, so it keeps the focus
    expect(document.activeElement).toBe(el)
    fireEvent.click(all())
    fireEvent.click(all())
    expect(got()).toEqual([])
    expect([all().checked, all().indeterminate]).toEqual([false, false])
  })

  it('there is nothing to select in an empty folder', async () => {
    await app()
    setMessages([])
    setTotal(0)
    expect(screen.queryByLabelText('Selecionar todas')).toBeNull()
  })

  it('the bar acts on all the picked messages at once', async () => {
    const { srv, container } = await app()
    fireEvent.click(box(rows(container)[0]))
    fireEvent.click(box(rows(container)[2]))
    const names = Array.from(bar()!.querySelectorAll('button')).map((b) => b.getAttribute('aria-label'))
    expect(names).toEqual(['Marcar como lidas', 'Adicionar aos favoritos', 'Arquivar', 'Mover para…', 'Marcar como spam', 'Excluir', 'Limpar seleção'])
    const star = screen.getByRole('button', { name: 'Adicionar aos favoritos' })
    star.focus()
    fireEvent.click(star)
    await settle()
    expect(got()).toEqual([3, 1]) // marking keeps them picked, for the next action
    expect(screen.getByRole('button', { name: 'Remover dos favoritos' })).toBe(star)
    expect(document.activeElement).toBe(star)
    fireEvent.click(screen.getByRole('button', { name: 'Arquivar' }))
    await settle()
    expect(srv.argsOf('Email/set')).toEqual([
      { mailbox: 'INBOX', ids: [3, 1], flagged: true },
      { mailbox: 'INBOX', ids: [3, 1], moveToRole: 'archive' },
    ])
    expect(rows(container)).toHaveLength(1)
    expect(bar()).toBeNull()
    expect(said()).toEqual([['2 mensagens arquivadas', 'info']])
  })

  it('"clear selection" and Escape let go of everything', async () => {
    const { container } = await app()
    fireEvent.click(all())
    fireEvent.click(screen.getByRole('button', { name: 'Limpar seleção' }))
    expect(got()).toEqual([])
    fireEvent.click(all())
    fireEvent.keyDown(rows(container)[0], { key: 'Escape' })
    expect(got()).toEqual([])
  })

  it('x picks the message that has the focus, or the open one', async () => {
    const { container } = await app()
    const [a, b] = rows(container)
    b.focus()
    fireEvent.keyDown(b, { key: 'x' })
    expect(got()).toEqual([2])
    fireEvent.keyDown(b, { key: 'x' })
    expect(got()).toEqual([])
    fireEvent.click(a)
    await settle()
    fireEvent.keyDown(document.body, { key: 'x' })
    expect(got()).toEqual([3])
  })

  it('Ctrl+A and ⌘+A take all the messages, but not while typing', async () => {
    await app()
    const search = document.getElementById('search') as HTMLInputElement
    const typing = new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true, cancelable: true })
    search.dispatchEvent(typing)
    expect(got()).toEqual([])
    expect(typing.defaultPrevented).toBe(false)
    const ev = new KeyboardEvent('keydown', { key: 'a', metaKey: true, bubbles: true, cancelable: true })
    document.body.dispatchEvent(ev)
    expect(got()).toEqual([3, 2, 1])
    expect(ev.defaultPrevented).toBe(true) // not the "select all the text" of the browser
    clearPicked()
    fireEvent.keyDown(document.body, { key: 'a', ctrlKey: true })
    expect(got()).toEqual([3, 2, 1])
  })

  it.each([
    ['e', { moveToRole: 'archive' }],
    ['#', { destroy: true }],
    ['s', { flagged: true }],
    ['I', { seen: true }],
  ])('the %s shortcut acts on the picked messages, not on the open one', async (key, change) => {
    const { srv, container } = await app()
    fireEvent.click(rows(container)[0])
    await settle()
    fireEvent.click(box(rows(container)[1]))
    fireEvent.click(box(rows(container)[2]))
    fireEvent.keyDown(document.body, { key, shiftKey: key === 'I' })
    await settle()
    expect(srv.argsOf('Email/set')).toEqual([{ mailbox: 'INBOX', ids: [2, 1], ...change }])
  })

  it('Shift+I and Shift+U mark the open message as read and unread', async () => {
    const { srv, container } = await app()
    fireEvent.click(rows(container)[0])
    await settle()
    fireEvent.keyDown(document.body, { key: 'U', shiftKey: true })
    fireEvent.keyDown(document.body, { key: 'I', shiftKey: true })
    await settle()
    expect(srv.argsOf('Email/set')).toEqual([{ mailbox: 'INBOX', ids: [3], seen: false }, { mailbox: 'INBOX', ids: [3], seen: true }])
  })

  it('the right button inside the selection opens a menu about all of it', async () => {
    const { srv, container } = await app()
    fireEvent.click(box(rows(container)[0]))
    fireEvent.click(box(rows(container)[1]))
    fireEvent.contextMenu(rows(container)[1])
    const menu = screen.getByRole('menu')
    expect(menu.querySelector('.ctx-title')!.textContent).toBe('2 mensagens')
    expect(screen.getByRole('menuitem', { name: 'Responder' }).getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Excluir' }))
    await settle()
    expect(srv.argsOf('Email/set')).toEqual([{ mailbox: 'INBOX', ids: [3, 2], destroy: true }])
    expect(said()).toEqual([['2 mensagens movidas para a Lixeira', 'info']])
  })

  it('the right button outside the selection moves the selection to that message', async () => {
    const { srv, container } = await app()
    fireEvent.click(box(rows(container)[0]))
    fireEvent.click(box(rows(container)[1]))
    fireEvent.contextMenu(rows(container)[2])
    expect(got()).toEqual([1])
    expect(screen.getByRole('menu').querySelector('.ctx-title')).toBeNull()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Arquivar' }))
    await settle()
    expect(srv.argsOf('Email/set')).toEqual([{ mailbox: 'INBOX', ids: [1], moveToRole: 'archive' }])
  })

  it('the right button with nothing picked does not start a selection', async () => {
    const { container } = await app()
    fireEvent.contextMenu(rows(container)[1])
    expect(got()).toEqual([])
    expect(bar()).toBeNull()
  })

  it('v asks where to move the picked messages, or the open one', async () => {
    const { srv, container } = await app()
    fireEvent.click(box(rows(container)[1]))
    fireEvent.click(box(rows(container)[2]))
    fireEvent.keyDown(document.body, { key: 'v' })
    await settle()
    expect(screen.getByRole('dialog').textContent).toContain('Mover para')
    fireEvent.click(screen.getByRole('option', { name: 'Projetos' }))
    await settle()
    expect(srv.argsOf('Email/set')).toEqual([{ mailbox: 'INBOX', ids: [2, 1], moveTo: 'Projetos' }])
    fireEvent.click(rows(container)[0])
    await settle()
    fireEvent.keyDown(document.body, { key: 'v' })
    await settle()
    fireEvent.click(screen.getByRole('option', { name: 'Arquivo' }))
    await settle()
    expect(srv.argsOf('Email/set').at(-1)).toEqual({ mailbox: 'INBOX', ids: [3], moveTo: 'Archive' })
  })

  it('v does nothing with no message open or picked', async () => {
    await app()
    fireEvent.keyDown(document.body, { key: 'v' })
    await settle()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('the help lists the selection shortcuts', async () => {
    await app()
    fireEvent.keyDown(document.body, { key: '?' })
    const help = screen.getByRole('dialog', { name: 'Atalhos de teclado' }).textContent
    expect(help).toContain('xSelecionar')
    expect(help).toContain('vMover para')
    expect(help).toContain('Ctrl+ASelecionar todas')
  })
})

describe('Mail: undo', () => {
  const rows = (c: HTMLElement) => Array.from(c.querySelectorAll('.row')) as HTMLElement[]
  const press = (target: EventTarget, init: KeyboardEventInit) => {
    const ev = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
    target.dispatchEvent(ev)
    return ev
  }
  /** The app, with a server that says where moved messages went. */
  const moving = async () => {
    const a = await app()
    a.srv.on('Email/set', (args) => (args.moveToRole || args.destroy ? { ok: true, moved: { mailbox: 'Archive', ids: args.ids.map((i: number) => i + 100) } } : { ok: true }))
    return a
  }

  it.each([
    ['Ctrl+Z', { key: 'z', ctrlKey: true }],
    ['⌘+Z', { key: 'z', metaKey: true }],
    ['with Caps Lock on', { key: 'Z', ctrlKey: true }],
  ])('%s takes the last action back', async (_name, keys) => {
    const { srv, container } = await moving()
    fireEvent.click(rows(container)[0])
    await settle()
    fireEvent.keyDown(document.body, { key: 'e' })
    await settle()
    expect(said()).toEqual([['Mensagem arquivada', 'info']])
    const ev = press(document.body, keys)
    await settle()
    expect(ev.defaultPrevented).toBe(true)
    expect(srv.argsOf('Email/set')).toEqual([{ mailbox: 'INBOX', ids: [3], moveToRole: 'archive' }, { mailbox: 'Archive', ids: [103], moveTo: 'INBOX' }])
    expect(said()).toEqual([['Ação desfeita', 'info']])
  })

  it('is left to the browser when there is nothing to undo', async () => {
    const { srv } = await moving()
    const ev = press(document.body, { key: 'z', ctrlKey: true })
    await settle()
    expect(ev.defaultPrevented).toBe(false)
    expect(srv.argsOf('Email/set')).toEqual([])
  })

  it('is left to the field while typing, and Ctrl+Shift+Z is not undo', async () => {
    const { srv, container } = await moving()
    fireEvent.click(rows(container)[0])
    await settle()
    fireEvent.keyDown(document.body, { key: 'e' })
    await settle()
    const typing = press(document.getElementById('search')!, { key: 'z', ctrlKey: true })
    const redo = press(document.body, { key: 'z', ctrlKey: true, shiftKey: true })
    await settle()
    expect([typing.defaultPrevented, redo.defaultPrevented]).toEqual([false, false])
    expect(srv.argsOf('Email/set')).toHaveLength(1)
  })

  it('waits while a question is on screen', async () => {
    const { srv, container } = await moving()
    fireEvent.click(rows(container)[0])
    await settle()
    fireEvent.keyDown(document.body, { key: 'e' })
    await settle()
    fireEvent.click(screen.getByLabelText('Nova pasta'))
    press(document.body, { key: 'z', ctrlKey: true })
    await settle()
    expect(srv.argsOf('Email/set')).toHaveLength(1)
  })

  it('takes back a mark too, which has no notice', async () => {
    const { srv, container } = await moving()
    fireEvent.click(rows(container)[0])
    await settle()
    fireEvent.keyDown(document.body, { key: 's' })
    await settle()
    press(document.body, { key: 'z', metaKey: true })
    await settle()
    expect(srv.argsOf('Email/set')).toEqual([{ mailbox: 'INBOX', ids: [3], flagged: true }, { mailbox: 'INBOX', ids: [3], flagged: false }])
  })

  it('the help lists it', async () => {
    await app()
    fireEvent.keyDown(document.body, { key: '?' })
    expect(screen.getByRole('dialog', { name: 'Atalhos de teclado' }).textContent).toContain('Ctrl+ZDesfazer')
  })
})

describe('Mail: actions of the folder', () => {
  const rows = (c: HTMLElement) => Array.from(c.querySelectorAll('.row')) as HTMLElement[]
  const items = () => screen.getAllByRole('menuitem').map((b) => b.querySelector('.ctx-label')!.textContent)
  const more = () => screen.queryByRole('button', { name: 'Ações da pasta' })
  const open = async (c: HTMLElement, name: string) => {
    fireEvent.click(Array.from(c.querySelectorAll('.sidebar .nav-item')).find((b) => b.querySelector('.grow')?.textContent === name)!)
    await settle()
  }

  it('the head of the list has a menu for the folder, named after it', async () => {
    const { container } = await app()
    expect(more()!.getAttribute('aria-haspopup')).toBe('menu')
    fireEvent.click(more()!)
    expect(screen.getByRole('menu').getAttribute('aria-label')).toBe('Ações da pasta')
    expect(screen.getByRole('menu').textContent).toContain('Entrada')
    expect(items()).toEqual(['Marcar todas como lidas'])
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    setMailboxes(allBoxes())
    await open(container, 'Lixeira')
    fireEvent.click(more()!)
    expect(screen.getByRole('menu').textContent).toContain('Lixeira')
    expect(items()).toEqual(['Marcar todas como lidas', 'Esvaziar Lixeira'])
  })

  it('marking all as read shows on the rows and on the count of the folder', async () => {
    const { srv, container } = await app()
    srv.on('Mailbox/markAllRead', () => ({ ok: true }))
    expect(rows(container).some((r) => r.classList.contains('unread'))).toBe(true)
    fireEvent.click(more()!)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Marcar todas como lidas' }))
    await settle()
    expect(srv.argsOf('Mailbox/markAllRead')).toEqual([{ mailbox: 'INBOX' }])
    expect(rows(container).some((r) => r.classList.contains('unread'))).toBe(false)
    expect(container.querySelector('.sidebar .nav-item.active .count')).toBeNull()
    fireEvent.click(more()!)
    expect(screen.getByRole('menuitem', { name: /Marcar todas como lidas/ }).getAttribute('aria-disabled')).toBe('true')
  })

  it('emptying the trash asks first, then leaves the list empty', async () => {
    const { srv, container } = await app()
    srv.on('Mailbox/empty', () => ({ ok: true }))
    setMailboxes(allBoxes())
    await open(container, 'Lixeira')
    expect(rows(container).length).toBeGreaterThan(0)
    fireEvent.click(more()!)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Esvaziar Lixeira' }))
    const dialog = await screen.findByRole('dialog', { name: 'Esvaziar a Lixeira?' })
    expect(srv.argsOf('Mailbox/empty')).toEqual([])
    fireEvent.click(within(dialog).getByRole('button', { name: 'Esvaziar' }))
    await settle()
    expect(srv.argsOf('Mailbox/empty')).toEqual([{ mailbox: 'Trash' }])
    expect(rows(container)).toHaveLength(0)
    expect(container.querySelector('.list-head')!.textContent).toContain('Nenhuma mensagem')
    expect(said()).toEqual([['Lixeira esvaziada', 'info']])
  })

  it('is not offered where the list is not the whole folder: a search, the favorites, a selection', async () => {
    const { container } = await app()
    await open(container, 'Favoritos')
    expect(more()).toBeNull()
    await open(container, 'Entrada')
    expect(more()).not.toBeNull()
    const search = document.getElementById('search') as HTMLInputElement
    fireEvent.input(search, { target: { value: 'contrato' } })
    fireEvent.submit(search.form!)
    await settle()
    expect(more()).toBeNull()
    await open(container, 'Entrada')
    fireEvent.keyDown(document.body, { key: 'a', ctrlKey: true })
    expect(more()).toBeNull()
  })
})

describe('Mail: context menu of a folder', () => {
  const item = (c: HTMLElement, name: string) =>
    Array.from(c.querySelectorAll('.sidebar .nav-item')).find((b) => b.querySelector('.grow')?.textContent === name) as HTMLElement
  const items = () => screen.getAllByRole('menuitem').map((b) => b.querySelector('.ctx-label')!.textContent)
  const menu = () => screen.queryByRole('menu')

  it('the right button on a folder opens its actions at the pointer, without opening the folder', async () => {
    const { container } = await app()
    const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 90, clientY: 400 })
    item(container, 'Projetos').dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(true)
    expect(menu()!.getAttribute('aria-label')).toBe('Ações da pasta')
    expect(menu()!.textContent).toContain('Projetos')
    expect([menu()!.style.left, menu()!.style.top]).toEqual(['90px', '400px'])
    expect(items()).toEqual(['Marcar todas como lidas', 'Nova subpasta…', 'Renomear…', 'Excluir pasta…'])
    expect(view().mailbox).toBe('INBOX')
  })

  it('a system folder offers only what fits it, under the name the app gives it', async () => {
    const { container } = await app()
    fireEvent.contextMenu(item(container, 'Entrada'))
    expect(menu()!.textContent).toContain('Entrada')
    expect(items()).toEqual(['Marcar todas como lidas'])
  })

  it.each([
    ['Shift+F10', { key: 'F10', shiftKey: true }],
    ['the menu key', { key: 'ContextMenu' }],
  ])('%s on a folder opens the same menu, and the focus comes back to the folder', async (_name, keys) => {
    const { container } = await app()
    const folder = item(container, 'Projetos')
    folder.focus()
    const ev = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...keys })
    folder.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(true)
    expect(items()).toContain('Renomear…')
    fireEvent.keyDown(menu()!, { key: 'Escape' })
    expect(menu()).toBeNull()
    expect(document.activeElement).toBe(folder)
  })

  it('the favorites are not a folder: the right button there opens no menu of ours', async () => {
    const { container } = await app()
    const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    item(container, 'Favoritos').dispatchEvent(ev)
    expect(menu()).toBeNull()
    expect(ev.defaultPrevented).toBe(false)
  })

  it('renaming from the menu shows the new name in the sidebar', async () => {
    const { srv, container } = await app()
    let list = boxes()
    srv.on('Mailbox/get', () => ({ list }))
    srv.on('Mailbox/rename', (a) => { list = list.map((b) => (b.id === a.mailbox ? { ...b, id: a.name, name: a.name } : b)); return { ok: true, id: a.name } })
    fireEvent.contextMenu(item(container, 'Projetos'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Renomear…' }))
    const name = (await screen.findByLabelText('Nome da pasta')) as HTMLInputElement
    expect(name.value).toBe('Projetos')
    fireEvent.input(name, { target: { value: 'Obras' } })
    fireEvent.click(screen.getByRole('button', { name: 'Renomear' }))
    await settle()
    expect(srv.argsOf('Mailbox/rename')).toEqual([{ mailbox: 'Projetos', name: 'Obras' }])
    expect(folders(container)).toEqual(['Obras'])
  })

  it('deleting the open folder from the menu goes back to the inbox', async () => {
    const { srv, container } = await app()
    let list = boxes()
    srv.on('Mailbox/get', () => ({ list }))
    srv.on('Mailbox/delete', (a) => { list = list.filter((b) => b.id !== a.mailbox); return { ok: true } })
    fireEvent.click(item(container, 'Projetos'))
    await settle()
    fireEvent.contextMenu(item(container, 'Projetos'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Excluir pasta…' }))
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Excluir a pasta “Projetos”?' })).getByRole('button', { name: 'Excluir' }))
    await settle()
    expect(srv.argsOf('Mailbox/delete')).toEqual([{ mailbox: 'Projetos' }])
    expect(folders(container)).toEqual([])
    expect(container.querySelector('.list-head h2')!.textContent).toBe('Entrada')
    expect(item(container, 'Entrada').classList.contains('active')).toBe(true)
  })
})
