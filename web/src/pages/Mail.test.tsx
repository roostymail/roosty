import { fireEvent, render, screen } from '@solidjs/testing-library'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Dialogs } from '../components/Dialog'
import { ContextMenus } from '../components/Menu'
import { setBrand, setMe, setToasts, toasts } from '../lib/state'
import { bodyOf, boxes, summary } from '../test/data'
import { fakeServer, settle, type FakeServer } from '../test/server'
import MailApp from './Mail'
import { setComposer } from './mail/Composer'
import { selected, setBody, setDrawer, setMailboxes, setMessages, setScreen, setSelected, setTotal, setView } from './mail/store'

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
