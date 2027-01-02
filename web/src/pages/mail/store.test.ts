import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setToasts, toasts } from '../../lib/state'
import { fakeServer, settle, type FakeServer } from '../../test/server'
import { bodyOf, boxes, summary } from '../../test/data'
import {
  body, closeMessage, drawer, loadMailboxes, loadMessages, loading, mailboxes, messages, moveTo, openMessage, openView,
  canUndo, clearPicked, forgetUndo, moveMany, undoLast, pickAll, picked, pickedMessages, pickOnly, pickRange, setFlagMany, togglePick,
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
  clearPicked()
  forgetUndo()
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

describe('picking messages', () => {
  const five = () => setMessages([5, 4, 3, 2, 1].map((n) => summary(n)))
  const got = () => pickedMessages().map((m) => m.id)

  it('toggles one message at a time, and answers in the order of the list', () => {
    five()
    togglePick(2)
    togglePick(4)
    expect(got()).toEqual([4, 2])
    expect(picked().has(4)).toBe(true)
    togglePick(4)
    expect(got()).toEqual([2])
  })

  it('takes the range from the last one touched to the one asked, in either direction, and keeps what was picked', () => {
    five()
    togglePick(4)
    pickRange(2)
    expect(got()).toEqual([4, 3, 2])
    pickRange(5) // from 2, the last one touched, up to the top
    expect(got()).toEqual([5, 4, 3, 2])
    clearPicked()
    togglePick(1)
    togglePick(1) // taken off, but still where a range starts
    pickRange(3)
    expect(got()).toEqual([3, 2, 1])
    clearPicked()
    togglePick(5)
    togglePick(2)
    pickRange(1) // what was picked outside the range stays
    expect(got()).toEqual([5, 2, 1])
  })

  it('letting go of everything forgets where a range would start', () => {
    five()
    togglePick(4)
    clearPicked()
    pickRange(2)
    expect(got()).toEqual([2])
  })

  it('a range with nothing touched before takes just that message', () => {
    five()
    pickRange(3)
    expect(got()).toEqual([3])
  })

  it('a range whose start left the list takes just that message', () => {
    five()
    togglePick(5)
    setMessages(messages().filter((m) => m.id !== 5))
    pickRange(2)
    expect(got()).toEqual([2])
  })

  it('takes all the messages on screen, only one, or none', () => {
    five()
    pickAll()
    expect(got()).toEqual([5, 4, 3, 2, 1])
    pickOnly(3)
    expect(got()).toEqual([3])
    clearPicked()
    expect(got()).toEqual([])
    expect(picked().size).toBe(0)
  })

  it('forgets a message that is no longer in the list', () => {
    five()
    pickAll()
    setMessages([summary(5), summary(1)])
    expect(got()).toEqual([5, 1])
    expect([...picked()]).toEqual([5, 1])
  })

  it('starts empty in another folder', async () => {
    mailServer(3)
    five()
    pickAll()
    openView({ mailbox: 'Projetos', title: 'Projetos' })
    expect(picked().size).toBe(0)
    await settle()
    expect(got()).toEqual([])
  })

  it('survives a refresh of the same folder', async () => {
    mailServer(3)
    await loadMessages()
    togglePick(2)
    await loadMessages()
    expect(got()).toEqual([2])
  })
})

describe('setFlagMany', () => {
  it('changes all of them at once with one request', async () => {
    const srv = mailServer(0)
    setMailboxes(boxes())
    setMessages([summary(3), summary(2, { unread: false }), summary(1)])
    await setFlagMany(messages(), 'seen', true)
    expect(messages().map((m) => m.unread)).toEqual([false, false, false])
    expect(srv.argsOf('Email/set')).toEqual([{ mailbox: 'INBOX', ids: [3, 2, 1], seen: true }])
    expect(srv.batches).toBe(1)
    expect(roleBox('inbox')!.unread).toBe(0) // two were unread, not three
  })

  it('counts only the ones that change when marking as unread', async () => {
    mailServer(0)
    setMailboxes(boxes())
    setMessages([summary(3), summary(2, { unread: false }), summary(1, { unread: false })])
    await setFlagMany(messages(), 'seen', false)
    expect(roleBox('inbox')!.unread).toBe(4)
  })

  it('sends one change for each folder when the messages come from more than one', async () => {
    const srv = mailServer(0)
    setMessages([summary(3), summary(9, { mailbox: 'Projetos' }), summary(1)])
    await setFlagMany(messages(), 'flagged', true)
    expect(srv.argsOf('Email/set')).toEqual([
      { mailbox: 'INBOX', ids: [3, 1], flagged: true },
      { mailbox: 'Projetos', ids: [9], flagged: true },
    ])
    expect(srv.batches).toBe(1)
  })

  it('does nothing with an empty list', async () => {
    const srv = mailServer(0)
    await setFlagMany([], 'seen', true)
    expect(srv.batches).toBe(0)
  })

  it('goes back to what the server has when the change is refused', async () => {
    const srv = mailServer(3)
    await loadMessages()
    srv.on('Email/set', () => { throw new Error('a caixa está somente para leitura') })
    await setFlagMany(messages(), 'flagged', true)
    await settle()
    expect(errors()).toEqual(['a caixa está somente para leitura'])
    expect(messages().map((m) => m.flagged)).toEqual([false, false, false])
  })
})

describe('moveMany', () => {
  const five = () => setMessages([5, 4, 3, 2, 1].map((n) => summary(n)))

  it('takes all of them out of the list with one request, tells the user once and forgets the picks', async () => {
    const srv = mailServer(0)
    five()
    setTotal(5)
    pickAll()
    await moveMany([messages()[1], messages()[3]], 'archive', '2 mensagens arquivadas')
    expect(ids()).toEqual([5, 3, 1])
    expect(total()).toBe(3)
    expect(srv.argsOf('Email/set')).toEqual([{ mailbox: 'INBOX', ids: [4, 2], moveToRole: 'archive' }])
    expect(toasts().map((t) => t.text)).toEqual(['2 mensagens arquivadas'])
    expect(pickedMessages().map((m) => m.id)).toEqual([5, 3, 1])
    expect(srv.calls.map((c) => c.method)).toEqual(['Email/set', 'Mailbox/get'])
  })

  it('deletes instead of moving when asked to destroy', async () => {
    const srv = mailServer(0)
    five()
    await moveMany(messages().slice(0, 2), 'destroy', 'x')
    expect(srv.argsOf('Email/set')).toEqual([{ mailbox: 'INBOX', ids: [5, 4], destroy: true }])
  })

  it('opens the next message that stays when the open one goes', async () => {
    const srv = mailServer(5)
    five()
    setSelected(messages()[1])
    await moveMany([messages()[1], messages()[2]], 'archive', 'x')
    await settle()
    expect(selected()?.id).toBe(2)
    expect(srv.argsOf('Email/body').map((a) => a.id)).toEqual([2])
  })

  it('opens the one before when nothing stays after the open one', async () => {
    mailServer(5)
    five()
    setSelected(messages()[4])
    await moveMany([messages()[3], messages()[4]], 'archive', 'x')
    await settle()
    expect(selected()?.id).toBe(3)
  })

  it('closes the reader when every message goes, or on a narrow screen', async () => {
    mailServer(5)
    five()
    setSelected(messages()[0])
    await moveMany(messages(), 'archive', 'x')
    expect(selected()).toBeNull()
    five()
    window.innerWidth = 390
    setSelected(messages()[0])
    await moveMany([messages()[0]], 'archive', 'x')
    expect(selected()).toBeNull()
  })

  it('leaves the open message alone when it is not one of them', async () => {
    const srv = mailServer(5)
    five()
    setSelected(messages()[0])
    await moveMany([messages()[1], messages()[2]], 'junk', 'x')
    expect(selected()?.id).toBe(5)
    expect(srv.argsOf('Email/body')).toEqual([])
  })

  it('does nothing with an empty list', async () => {
    const srv = mailServer(0)
    await moveMany([], 'archive', 'x')
    expect(srv.batches).toBe(0)
    expect(toasts()).toEqual([])
  })

  it('brings the messages back and explains when the move is refused', async () => {
    const srv = mailServer(3)
    await loadMessages()
    srv.on('Email/set', () => { throw new Error('a pasta Arquivo não existe') })
    await moveMany(messages().slice(0, 2), 'archive', '2 mensagens arquivadas')
    await settle()
    expect(errors()).toEqual(['a pasta Arquivo não existe'])
    expect(toasts()).toHaveLength(1)
    expect(ids()).toEqual([3, 2, 1])
  })
})

describe('undo', () => {
  const five = () => setMessages([5, 4, 3, 2, 1].map((n) => summary(n)))
  /** A server that says where moved messages went: to Archive, with ids 100 higher. */
  const moving = () => {
    const srv = mailServer(5)
    srv.on('Email/set', (a) => (a.moveToRole || a.moveTo || a.destroy
      ? { ok: true, moved: { mailbox: a.moveTo || (a.destroy ? 'Trash' : 'Archive'), ids: a.ids.map((i: number) => i + 100) } }
      : { ok: true }))
    return srv
  }
  const notices = () => toasts().map((t) => [t.text, t.action?.label])

  describe('of a move', () => {
    it('the notice offers to undo when the server said where the messages went', async () => {
      moving()
      five()
      await moveMany(messages().slice(0, 2), 'archive', '2 mensagens arquivadas')
      expect(notices()).toEqual([['2 mensagens arquivadas', 'Desfazer']])
      expect(canUndo()).toBe(true)
    })

    it('undoing moves them back from where they are, with the ids they have there, and shows the folder again', async () => {
      const srv = moving()
      five()
      await moveMany(messages().slice(0, 2), 'archive', '2 mensagens arquivadas')
      await settle()
      srv.calls.length = 0
      toasts()[0].action!.run()
      await settle()
      expect(srv.argsOf('Email/set')).toEqual([{ mailbox: 'Archive', ids: [105, 104], moveTo: 'INBOX' }])
      expect(srv.calls.map((c) => c.method).sort()).toEqual(['Email/get', 'Email/query', 'Email/set', 'Mailbox/get'])
      expect(ids()).toEqual([5, 4, 3, 2, 1]) // what the server now has
      expect(notices()).toEqual([['Ação desfeita', undefined]])
      expect(canUndo()).toBe(false)
    })

    it('undoLast does the same as the button, and only once', async () => {
      const srv = moving()
      five()
      await moveMany([messages()[0]], 'destroy', 'Movida para a Lixeira')
      expect(await undoLast()).toBe(true)
      await settle()
      expect(srv.argsOf('Email/set').at(-1)).toEqual({ mailbox: 'Trash', ids: [105], moveTo: 'INBOX' })
      expect(notices()).toEqual([['Ação desfeita', undefined]]) // the notice with the button is gone
      expect(await undoLast()).toBe(false)
      expect(srv.argsOf('Email/set')).toHaveLength(2)
    })

    it('takes each message back to the folder it came from', async () => {
      const srv = moving()
      const list = [summary(3), summary(9, { mailbox: 'Projetos' }), summary(1)]
      setMessages(list)
      await moveMany(list, 'archive', 'x')
      await undoLast()
      expect(srv.argsOf('Email/set').slice(2)).toEqual([
        { mailbox: 'Archive', ids: [103, 101], moveTo: 'INBOX' },
        { mailbox: 'Archive', ids: [109], moveTo: 'Projetos' },
      ])
      expect(srv.batches - 2).toBeLessThanOrEqual(3) // one request for the way back, then the refresh
    })

    it.each([
      ['says nothing about where they went', () => ({ ok: true })],
      ['gives fewer ids than messages', (a: any) => ({ ok: true, moved: { mailbox: 'Archive', ids: a.ids.slice(1) } })],
      ['gives ids that are not numbers', (a: any) => ({ ok: true, moved: { mailbox: 'Archive', ids: a.ids.map(String) } })],
      ['gives ids that cannot exist', (a: any) => ({ ok: true, moved: { mailbox: 'Archive', ids: a.ids.map(() => -1) } })],
      ['names no folder', (a: any) => ({ ok: true, moved: { mailbox: '', ids: a.ids } })],
      ['names something that is not a folder', (a: any) => ({ ok: true, moved: { mailbox: { toString: () => 'INBOX' }, ids: a.ids } })],
      ['sends something else', () => ({ ok: true, moved: 'Archive' })],
    ])('offers no undo when the server %s', async (_name, answer) => {
      const srv = mailServer(5)
      srv.on('Email/set', answer)
      five()
      await moveMany(messages().slice(0, 2), 'archive', '2 mensagens arquivadas')
      expect(notices()).toEqual([['2 mensagens arquivadas', undefined]])
      expect(canUndo()).toBe(false)
      expect(await undoLast()).toBe(false)
      expect(srv.argsOf('Email/set')).toHaveLength(1)
    })

    it('offers none when one of the folders is missing from the answer', async () => {
      const srv = mailServer(5)
      srv.on('Email/set', (a) => (a.mailbox === 'INBOX' ? { ok: true, moved: { mailbox: 'Archive', ids: a.ids } } : { ok: true }))
      const list = [summary(3), summary(9, { mailbox: 'Projetos' })]
      setMessages(list)
      await moveMany(list, 'archive', 'x')
      expect(canUndo()).toBe(false)
    })

    it('a move that failed leaves nothing to undo, not even an older action', async () => {
      const srv = moving()
      five()
      await moveMany([messages()[0]], 'archive', 'x')
      srv.on('Email/set', () => { throw new Error('a pasta Arquivo não existe') })
      await moveMany([messages()[0]], 'archive', 'x')
      expect(canUndo()).toBe(false)
    })

    it('a newer action takes the place of the older one', async () => {
      const srv = moving()
      five()
      await moveMany([messages()[0]], 'archive', 'a')
      await moveMany([messages()[0]], 'junk', 'b')
      await undoLast()
      expect(srv.argsOf('Email/set').at(-1)).toEqual({ mailbox: 'Archive', ids: [104], moveTo: 'INBOX' })
      expect(await undoLast()).toBe(false)
      expect(toasts().filter((t) => t.action)).toEqual([]) // the button of the older notice went with it
    })

    it('lasts six seconds, like the notice', async () => {
      const now = vi.spyOn(Date, 'now')
      now.mockReturnValue(1_000_000)
      const srv = moving()
      five()
      await moveMany([messages()[0]], 'archive', 'x')
      now.mockReturnValue(1_005_900)
      expect(canUndo()).toBe(true)
      now.mockReturnValue(1_006_100)
      expect(canUndo()).toBe(false)
      expect(await undoLast()).toBe(false)
      expect(srv.argsOf('Email/set')).toHaveLength(1)
    })

    it('the notice stays six seconds', async () => {
      vi.useFakeTimers()
      moving()
      five()
      const done = moveMany([messages()[0]], 'archive', 'Mensagem arquivada')
      await vi.advanceTimersByTimeAsync(5900)
      await done
      expect(notices()).toEqual([['Mensagem arquivada', 'Desfazer']])
      await vi.advanceTimersByTimeAsync(200)
      expect(notices()).toEqual([])
    })

    it('says so when the way back fails, and shows what the server has', async () => {
      const srv = moving()
      five()
      await moveMany([messages()[0]], 'archive', 'x')
      await settle()
      srv.on('Email/set', () => { throw new Error('a mensagem não está mais lá') })
      expect(await undoLast()).toBe(true)
      await settle()
      expect(errors()).toEqual(['a mensagem não está mais lá'])
      expect(ids()).toEqual([5, 4, 3, 2, 1])
      expect(canUndo()).toBe(false)
    })
  })

  describe('of a mark', () => {
    it('puts back only the messages that had changed', async () => {
      const srv = mailServer(0)
      setMailboxes(boxes())
      setMessages([summary(3), summary(2, { unread: false }), summary(1)])
      await setFlagMany(messages(), 'seen', true)
      expect(toasts()).toEqual([]) // marking is quiet: no notice
      expect(canUndo()).toBe(true)
      expect(await undoLast()).toBe(true)
      expect(srv.argsOf('Email/set')).toEqual([{ mailbox: 'INBOX', ids: [3, 2, 1], seen: true }, { mailbox: 'INBOX', ids: [3, 1], seen: false }])
      expect(messages().map((m) => m.unread)).toEqual([true, false, true])
      expect(roleBox('inbox')!.unread).toBe(2)
      expect(await undoLast()).toBe(false) // undoing is not itself something to undo
    })

    it('works for favorites, and does nothing when nothing had changed', async () => {
      const srv = mailServer(0)
      setMessages([summary(3, { flagged: true }), summary(2)])
      await setFlagMany(messages(), 'flagged', true)
      await undoLast()
      expect(srv.argsOf('Email/set').at(-1)).toEqual({ mailbox: 'INBOX', ids: [2], flagged: false })
      await setFlagMany(messages(), 'flagged', false)
      await setFlagMany(messages(), 'flagged', false)
      expect(canUndo()).toBe(false)
    })

    it('a mark that was refused leaves nothing to undo', async () => {
      const srv = mailServer(3)
      await loadMessages()
      srv.on('Email/set', () => { throw new Error('somente leitura') })
      await setFlagMany(messages(), 'flagged', true)
      expect(canUndo()).toBe(false)
    })
  })

  it('opening a message is not something to undo', async () => {
    mailServer(3)
    setMailboxes(boxes())
    await loadMessages()
    await openMessage(messages()[0])
    expect(canUndo()).toBe(false)
  })
})
