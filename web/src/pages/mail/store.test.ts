import { beforeEach, describe, expect, it } from 'vitest'
import { setToasts, toasts } from '../../lib/state'
import { fakeServer, settle, type FakeServer } from '../../test/server'
import { bodyOf, boxes, summary } from '../../test/data'
import {
  body, closeMessage, drawer, loadMailboxes, loadMessages, loading, mailboxes, messages, moveTo, openMessage, openView,
  roleBox, screen, selected, setBody, setDrawer, setFlag, setMailboxes, setMessages, setScreen, setSelected, setTotal, setView, total, view,
} from './store'

const INBOX = { mailbox: 'INBOX', title: 'Entrada' }
const ids = () => messages().map((m) => m.id)
const errors = () => toasts().filter((t) => t.kind === 'error').map((t) => t.text)

/** A server with `count` messages in the inbox, newest (highest id) first. */
function mailServer(count: number): FakeServer {
  const all = Array.from({ length: count }, (_, i) => summary(count - i))
  return fakeServer({
    'Mailbox/get': () => ({ list: boxes() }),
    'Email/query': (a) => ({ ids: all.slice(a.position, a.position + a.limit).map((m) => m.id), total: all.length, position: a.position }),
    'Email/get': (a) => ({ list: all.filter((m) => a.ids.includes(m.id)) }),
    'Email/body': (a) => bodyOf(all.find((m) => m.id === a.id)!),
    'Email/set': () => ({ ok: true }),
  })
}

beforeEach(() => {
  setView(INBOX)
  setMailboxes([])
  setMessages([])
  setTotal(0)
  setSelected(null)
  setBody(null)
  setScreen('mail')
  setDrawer(false)
  setToasts([])
  window.innerWidth = 1280
})

describe('loadMailboxes', () => {
  it('keeps the folders of the server and finds them by role', async () => {
    mailServer(0)
    await loadMailboxes()
    expect(mailboxes().map((m) => m.id)).toEqual(['INBOX', 'Drafts', 'Archive', 'Projetos'])
    expect(roleBox('archive')?.id).toBe('Archive')
    expect(roleBox('junk')).toBeUndefined()
  })

  it('tells the user when it fails and keeps the folders it had', async () => {
    const srv = mailServer(0)
    await loadMailboxes()
    srv.on('Mailbox/get', () => { throw new Error('não foi possível falar com o servidor de email') })
    await loadMailboxes()
    expect(errors()).toEqual(['não foi possível falar com o servidor de email'])
    expect(mailboxes()).toHaveLength(4)
  })
})

describe('loadMessages', () => {
  it('asks for the first page of the current folder and shows it', async () => {
    const srv = mailServer(3)
    await loadMessages()
    expect(srv.argsOf('Email/query')).toEqual([{ mailbox: 'INBOX', filter: {}, position: 0, limit: 50 }])
    expect(srv.argsOf('Email/get')).toEqual([{ mailbox: 'INBOX', ids: [3, 2, 1] }])
    expect(ids()).toEqual([3, 2, 1])
    expect(total()).toBe(3)
    expect(loading()).toBe(false)
  })

  it('sends only the filters of the view', async () => {
    const srv = mailServer(3)
    setView({ mailbox: 'INBOX', title: 'Busca', text: 'fatura', unread: true })
    await loadMessages()
    setView({ mailbox: 'INBOX', title: 'Favoritos', flagged: true })
    await loadMessages()
    expect(srv.argsOf('Email/query').map((a) => a.filter)).toEqual([{ text: 'fatura', unread: true }, { flagged: true }])
  })

  it('adds the next page after the ones already shown', async () => {
    const srv = mailServer(120)
    await loadMessages()
    await loadMessages(true)
    expect(srv.argsOf('Email/query').map((a) => a.position)).toEqual([0, 50])
    expect(ids()).toHaveLength(100)
    expect(new Set(ids()).size).toBe(100)
    expect(ids()[0]).toBe(120)
    expect(ids()[99]).toBe(21)
    expect(total()).toBe(120)
  })

  it('drops an answer that arrives after the user went to another folder', async () => {
    mailServer(3)
    const late = loadMessages()
    setView({ mailbox: 'Projetos', title: 'Projetos' })
    await late
    expect(ids()).toEqual([])
    expect(total()).toBe(0)
  })

  it('refreshes the open message with what the server now says', async () => {
    const srv = mailServer(3)
    setSelected(summary(2, { unread: true }))
    srv.on('Email/get', () => ({ list: [summary(2, { unread: false, flagged: true })] }))
    await loadMessages()
    expect(selected()).toMatchObject({ id: 2, unread: false, flagged: true })
  })

  it('keeps the open message when it is no longer in the list', async () => {
    mailServer(3)
    setSelected(summary(99))
    await loadMessages()
    expect(selected()?.id).toBe(99)
  })

  it('tells the user when it fails and stops the loading state', async () => {
    const srv = mailServer(3)
    srv.on('Email/query', () => { throw new Error('pasta não encontrada') })
    await loadMessages()
    expect(errors()).toEqual(['pasta não encontrada'])
    expect(loading()).toBe(false)
  })
})

describe('openView', () => {
  it('clears what belonged to the previous folder and loads the new one', async () => {
    const srv = mailServer(3)
    await loadMessages()
    setSelected(summary(3))
    setBody(bodyOf(summary(3)))
    setScreen('settings')
    setDrawer(true)
    openView({ mailbox: 'Projetos', title: 'Projetos' })
    expect([ids(), selected(), body(), screen(), drawer()]).toEqual([[], null, null, 'mail', false])
    await settle()
    expect(srv.argsOf('Email/query').at(-1)?.mailbox).toBe('Projetos')
    expect(view().title).toBe('Projetos')
  })
})

describe('openMessage', () => {
  it('shows the body, marks the message as read and lowers the unread count', async () => {
    const srv = mailServer(3)
    await loadMailboxes()
    await loadMessages()
    await openMessage(messages()[0])
    expect(srv.argsOf('Email/body')).toEqual([{ mailbox: 'INBOX', id: 3, allowRemote: false }])
    expect(body()?.message.text).toBe('Texto 3')
    expect(messages()[0].unread).toBe(false)
    expect(selected()?.unread).toBe(false)
    expect(roleBox('inbox')?.unread).toBe(1)
  })

  it('does not change the unread count for a message already read', async () => {
    mailServer(3)
    await loadMailboxes()
    await openMessage(summary(2, { unread: false }))
    expect(roleBox('inbox')?.unread).toBe(2)
  })

  it('never takes the unread count below zero', async () => {
    mailServer(3)
    setMailboxes([{ id: 'INBOX', name: 'INBOX', role: 'inbox', total: 3, unread: 0 }])
    await openMessage(summary(2))
    expect(roleBox('inbox')?.unread).toBe(0)
  })

  it('keeps the body on screen while remote images are being loaded', async () => {
    const srv = mailServer(3)
    await openMessage(summary(3))
    const pending = openMessage(selected()!, true)
    expect(body()).not.toBeNull()
    await pending
    expect(srv.argsOf('Email/body').at(-1)).toEqual({ mailbox: 'INBOX', id: 3, allowRemote: true })
  })

  it('drops a body that arrives after another message was opened', async () => {
    mailServer(3)
    const slow = openMessage(summary(3))
    setSelected(summary(1))
    await slow
    expect(body()).toBeNull()
    expect(selected()?.id).toBe(1)
  })

  it('tells the user when the message cannot be opened', async () => {
    const srv = mailServer(3)
    srv.on('Email/body', () => { throw new Error('esta mensagem é grande demais para abrir no webmail') })
    await openMessage(summary(3))
    expect(errors()).toEqual(['esta mensagem é grande demais para abrir no webmail'])
    expect(body()).toBeNull()
  })

  it('closing forgets the message and its body', async () => {
    mailServer(3)
    await openMessage(summary(3))
    closeMessage()
    expect([selected(), body()]).toEqual([null, null])
  })
})

describe('setFlag', () => {
  it('shows the change at once and sends it to the server', async () => {
    const srv = mailServer(3)
    await loadMailboxes()
    await loadMessages()
    const pending = setFlag(messages()[0], 'flagged', true)
    expect(messages()[0].flagged).toBe(true)
    await pending
    expect(srv.argsOf('Email/set')).toEqual([{ mailbox: 'INBOX', ids: [3], flagged: true }])
    expect(roleBox('inbox')?.unread).toBe(2)
  })

  it('moves the unread count with read and unread', async () => {
    const srv = mailServer(3)
    await loadMailboxes()
    await loadMessages()
    await setFlag(messages()[0], 'seen', true)
    expect([messages()[0].unread, roleBox('inbox')?.unread]).toEqual([false, 1])
    await setFlag(messages()[0], 'seen', false)
    expect([messages()[0].unread, roleBox('inbox')?.unread]).toEqual([true, 2])
    expect(srv.argsOf('Email/set').map((a) => a.seen)).toEqual([true, false])
  })

  it('changes the open message too', async () => {
    mailServer(3)
    await loadMessages()
    setSelected(messages()[1])
    await setFlag(messages()[1], 'flagged', true)
    expect(selected()?.flagged).toBe(true)
  })

  it('goes back to what the server has when the change is refused', async () => {
    const srv = mailServer(3)
    await loadMessages()
    srv.on('Email/set', () => { throw new Error('argumentos inválidos') })
    await setFlag(messages()[0], 'flagged', true)
    await settle()
    expect(errors()).toEqual(['argumentos inválidos'])
    expect(messages()[0].flagged).toBe(false)
    expect(srv.argsOf('Email/query')).toHaveLength(2)
  })
})

describe('moveTo', () => {
  it('takes the message out of the list, tells the user and refreshes the folders', async () => {
    const srv = mailServer(3)
    await loadMessages()
    await moveTo(messages()[1], 'archive', 'Mensagem arquivada')
    await settle()
    expect(ids()).toEqual([3, 1])
    expect(total()).toBe(2)
    expect(srv.argsOf('Email/set')).toEqual([{ mailbox: 'INBOX', ids: [2], moveToRole: 'archive' }])
    expect(toasts().map((t) => [t.text, t.kind])).toEqual([['Mensagem arquivada', 'info']])
    expect(srv.argsOf('Mailbox/get')).toHaveLength(1)
  })

  it('asks the server to delete, not to move, when the message is destroyed', async () => {
    const srv = mailServer(3)
    await loadMessages()
    await moveTo(messages()[0], 'destroy', 'Mensagem excluída')
    expect(srv.argsOf('Email/set')).toEqual([{ mailbox: 'INBOX', ids: [3], destroy: true }])
  })

  it('opens the next message on a wide screen', async () => {
    const srv = mailServer(3)
    await loadMessages()
    await openMessage(messages()[1])
    await moveTo(messages()[1], 'trash', 'Movida para a Lixeira')
    await settle()
    expect(selected()?.id).toBe(1)
    expect(srv.argsOf('Email/body').map((a) => a.id)).toEqual([2, 1])
  })

  it('opens the previous message when the last of the list is moved', async () => {
    mailServer(3)
    await loadMessages()
    await openMessage(messages()[2])
    await moveTo(messages()[2], 'trash', 'Movida para a Lixeira')
    await settle()
    expect(selected()?.id).toBe(2)
  })

  it('goes back to the list on a narrow screen', async () => {
    const srv = mailServer(3)
    window.innerWidth = 400
    await loadMessages()
    await openMessage(messages()[1])
    await moveTo(messages()[1], 'trash', 'Movida para a Lixeira')
    await settle()
    expect([selected(), body()]).toEqual([null, null])
    expect(srv.argsOf('Email/body')).toHaveLength(1)
  })

  it('leaves the open message alone when another one is moved', async () => {
    mailServer(3)
    await loadMessages()
    await openMessage(messages()[0])
    await moveTo(messages()[2], 'archive', 'Mensagem arquivada')
    expect(selected()?.id).toBe(3)
  })

  it('brings the message back and explains when the move is refused', async () => {
    const srv = mailServer(3)
    await loadMessages()
    srv.on('Email/set', () => { throw new Error('não foi possível mover') })
    await moveTo(messages()[1], 'archive', 'Mensagem arquivada')
    await settle()
    expect(ids()).toEqual([3, 2, 1])
    expect(total()).toBe(3)
    expect(toasts().map((t) => [t.text, t.kind])).toEqual([['não foi possível mover', 'error']])
  })
})
