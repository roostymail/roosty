import { fireEvent, render, screen } from '@solidjs/testing-library'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Dialogs } from '../components/Dialog'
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
