import { fireEvent, render, screen } from '@solidjs/testing-library'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Dialogs } from '../../components/Dialog'
import type { MenuEntry, MenuItem } from '../../components/Menu'
import { setMe, setToasts, toasts } from '../../lib/state'
import { allBoxes, bodyOf, summary } from '../../test/data'
import { fakeServer, settle, type FakeServer } from '../../test/server'
import { batchBar, folderMenu, folderNameProblem, messageMenu, menuTitle, moveToFolder } from './actions'
import { composer, setComposer } from './Composer'
import { body, clearPicked, canUndo, forgetUndo, frameDrawn, mailboxes, messages, selected, total, view, setBody, setMailboxes, setMessages, setSelected, setTotal, setView, setFrameDrawn } from './store'

const labels = (entries: MenuEntry[]) => entries.map((e) => (e === 'separator' ? '—' : e.label))
const pick = (entries: MenuEntry[], label: string) => {
  const it = entries.find((e): e is MenuItem => e !== 'separator' && e.label === label)
  if (!it) throw new Error(`no "${label}" in: ${labels(entries).join(', ')}`)
  return it
}
const inBox = (mailbox: string, patch = {}) => summary(7, { mailbox, unread: false, ...patch })

let srv: FakeServer
beforeEach(() => {
  setMailboxes(allBoxes())
  setView({ mailbox: 'INBOX', title: 'Entrada' })
  setMessages([summary(8), summary(7, { unread: false }), summary(6)])
  setTotal(3)
  setSelected(null)
  setBody(null)
  setComposer(null)
  setToasts([])
  clearPicked()
  forgetUndo()
  setMe({ email: 'marina@roosty.test', prefs: {} })
  window.innerWidth = 1280
  srv = fakeServer({
    'Email/set': () => ({ ok: true }),
    'Email/body': (a) => bodyOf(summary(a.id, { mailbox: a.mailbox })),
    'Mailbox/get': () => ({ list: allBoxes() }),
  })
})

describe('messageMenu: what is offered', () => {
  it('in the inbox: open, answer, mark, organize', () => {
    expect(labels(messageMenu(inBox('INBOX')))).toEqual([
      'Abrir', '—', 'Responder', 'Responder a todos', 'Encaminhar', '—',
      'Marcar como não lida', 'Adicionar aos favoritos', '—', 'Arquivar', 'Mover para…', 'Marcar como spam', 'Excluir', '—', 'Mais',
    ])
  })

  it('the labels follow the state of the message', () => {
    const m = messageMenu(inBox('INBOX', { unread: true, flagged: true }))
    expect(labels(m)).toContain('Marcar como lida')
    expect(labels(m)).toContain('Remover dos favoritos')
  })

  it('shows only shortcuts that exist, and marks what destroys', () => {
    const m = messageMenu(inBox('INBOX'))
    const keys = Object.fromEntries(m.filter((e): e is MenuItem => e !== 'separator').map((e) => [e.label, e.shortcut]))
    expect(keys).toEqual({
      Abrir: 'Enter', Responder: 'r', 'Responder a todos': 'a', Encaminhar: 'f', 'Marcar como não lida': undefined,
      'Adicionar aos favoritos': 's', Arquivar: 'e', 'Mover para…': 'v', 'Marcar como spam': '!', Excluir: '#', Mais: undefined,
    })
    expect(m.filter((e): e is MenuItem => e !== 'separator' && !!e.danger).map((e) => e.label)).toEqual([])
    expect(m.every((e) => e === 'separator' || e.icon)).toBe(true)
  })

  it.each([
    ['Archive', { without: ['Arquivar'], has: ['Excluir', 'Marcar como spam'] }],
    ['Sent', { without: ['Marcar como spam'], has: ['Arquivar', 'Responder'] }],
    ['Drafts', { without: ['Responder', 'Responder a todos', 'Encaminhar', 'Marcar como spam', 'Arquivar', 'Mover para…'], has: ['Abrir', 'Continuar escrevendo', 'Excluir'] }],
    ['Junk', { without: ['Marcar como spam', 'Arquivar'], has: ['Não é spam', 'Excluir'] }],
    ['Trash', { without: ['Excluir', 'Arquivar', 'Marcar como spam'], has: ['Restaurar', 'Excluir definitivamente'] }],
    ['Projetos', { without: ['Restaurar', 'Não é spam'], has: ['Arquivar', 'Mover para…', 'Marcar como spam', 'Excluir'] }],
  ])('in %s the menu fits the folder', (box, { without, has }) => {
    const got = labels(messageMenu(inBox(box)))
    for (const l of has) expect(got, l).toContain(l)
    for (const l of without) expect(got, l).not.toContain(l)
    expect(got[0]).not.toBe('—')
    expect(got.at(-1)).not.toBe('—')
    expect(got.join(' ')).not.toContain('— —')
  })

  it('only the permanent deletion is marked as destructive', () => {
    const m = messageMenu(inBox('Trash'))
    expect(m.filter((e): e is MenuItem => e !== 'separator' && !!e.danger).map((e) => e.label)).toEqual(['Excluir definitivamente'])
  })
})

describe('messageMenu: what each action does', () => {
  const act = async (label: string, m = messages()[1]) => {
    pick(messageMenu(m), label).run!()
    await settle()
  }

  it('Abrir opens the message', async () => {
    await act('Abrir')
    expect(selected()?.id).toBe(7)
    expect(srv.argsOf('Email/body')).toEqual([{ mailbox: 'INBOX', id: 7, allowRemote: false }])
  })

  it.each([
    ['Responder', 'Re: Assunto 7', 'Ana Ribeiro <ana@roosty.test>'],
    ['Responder a todos', 'Re: Assunto 7', 'Ana Ribeiro <ana@roosty.test>'],
    ['Encaminhar', 'Fwd: Assunto 7', ''],
  ])('%s opens the message first, then the composer about it', async (label, subject, to) => {
    setSelected(summary(6))
    setBody(bodyOf(summary(6)))
    await act(label)
    expect(selected()?.id).toBe(7)
    expect([composer()?.subject, composer()?.to]).toEqual([subject, to])
  })

  it('answers nothing when the message could not be opened', async () => {
    srv.on('Email/body', () => { throw new Error('esta mensagem é grande demais para abrir no webmail') })
    await act('Responder')
    expect(composer()).toBeNull()
    expect(toasts().map((t) => t.text)).toEqual(['esta mensagem é grande demais para abrir no webmail'])
  })

  it('marks as unread and as read', async () => {
    await act('Marcar como não lida')
    expect(messages()[1].unread).toBe(true)
    await act('Marcar como lida')
    expect(messages()[1].unread).toBe(false)
    expect(srv.argsOf('Email/set')).toEqual([{ mailbox: 'INBOX', ids: [7], seen: false }, { mailbox: 'INBOX', ids: [7], seen: true }])
  })

  it('adds to and removes from the favorites', async () => {
    await act('Adicionar aos favoritos')
    await act('Remover dos favoritos')
    expect(srv.argsOf('Email/set').map((a) => a.flagged)).toEqual([true, false])
  })

  it.each([
    ['Arquivar', 'INBOX', { moveToRole: 'archive' }, 'Mensagem arquivada'],
    ['Marcar como spam', 'INBOX', { moveToRole: 'junk' }, 'Movida para Spam'],
    ['Excluir', 'INBOX', { destroy: true }, 'Movida para a Lixeira'],
    ['Não é spam', 'Junk', { moveToRole: 'inbox' }, 'Movida para a Entrada'],
    ['Restaurar', 'Trash', { moveToRole: 'inbox' }, 'Movida para a Entrada'],
  ])('%s takes the message out of the list and says where it went', async (label, box, args, said) => {
    setMessages([summary(8, { mailbox: box }), summary(7, { mailbox: box, unread: false })])
    await act(label)
    expect(srv.argsOf('Email/set')).toEqual([{ mailbox: box, ids: [7], ...args }])
    expect(messages().map((m) => m.id)).toEqual([8])
    expect(toasts().map((t) => t.text)).toEqual([said])
  })

  it('Excluir definitivamente asks first, and deletes only on a yes', async () => {
    setMessages([summary(7, { mailbox: 'Trash', unread: false, subject: 'Fatura <b>vencida</b>' })])
    render(() => <Dialogs />)
    await act('Excluir definitivamente', messages()[0])
    const q = screen.getByRole('dialog')
    expect(q.textContent).toContain('Excluir definitivamente?')
    expect(q.textContent).toContain('“Fatura <b>vencida</b>” será apagada para sempre. Não dá para desfazer.')
    expect(q.querySelector('b')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    await settle()
    expect(srv.argsOf('Email/set')).toEqual([])
    expect(messages()).toHaveLength(1)

    await act('Excluir definitivamente', messages()[0])
    fireEvent.click(screen.getByRole('button', { name: 'Excluir' }))
    await settle()
    expect(srv.argsOf('Email/set')).toEqual([{ mailbox: 'Trash', ids: [7], destroy: true }])
    expect(messages()).toHaveLength(0)
    expect(toasts().map((t) => t.text)).toEqual(['Mensagem excluída para sempre'])
  })
})

describe('messageMenu: several messages', () => {
  const three = (box = 'INBOX', patch = {}) => [summary(8, { mailbox: box, ...patch }), summary(7, { mailbox: box, unread: false, ...patch }), summary(6, { mailbox: box, ...patch })]
  const run = async (list: ReturnType<typeof three>, label: string) => {
    pick(messageMenu(list), label).run!()
    await settle()
  }

  it('a list of one is the menu of that message', () => {
    expect(messageMenu([inBox('Sent')])).toEqual(messageMenu(inBox('Sent')).map((e) => (e === 'separator' ? e : expect.objectContaining({ id: e.id, label: e.label }))))
  })

  it('the title says how many', () => {
    expect(menuTitle(three())).toBe('3 mensagens')
    expect(menuTitle([inBox('INBOX')])).toBeUndefined()
  })

  it('what works on one message only is shown, but turned off and explained', () => {
    const m = messageMenu(three())
    expect(labels(m)).toEqual([
      'Abrir', '—', 'Responder', 'Responder a todos', 'Encaminhar', '—',
      'Marcar como lidas', 'Adicionar aos favoritos', '—', 'Arquivar', 'Mover para…', 'Marcar como spam', 'Excluir', '—', 'Mais',
    ])
    for (const l of ['Abrir', 'Responder', 'Responder a todos', 'Encaminhar', 'Mais']) {
      expect(pick(m, l), l).toMatchObject({ disabled: true, hint: 'Só com uma mensagem selecionada' })
    }
    for (const l of ['Marcar como lidas', 'Adicionar aos favoritos', 'Arquivar', 'Mover para…', 'Marcar como spam', 'Excluir']) {
      expect(pick(m, l).disabled, l).toBeFalsy()
    }
  })

  it('marks as read while any is unread, and as unread when all are read', async () => {
    const list = three()
    setMessages(list)
    await run(list, 'Marcar como lidas')
    expect(messages().map((m) => m.unread)).toEqual([false, false, false])
    expect(srv.argsOf('Email/set')).toEqual([{ mailbox: 'INBOX', ids: [8, 7, 6], seen: true }])
    expect(labels(messageMenu(messages()))).toContain('Marcar como não lidas')
    await run(messages(), 'Marcar como não lidas')
    expect(messages().map((m) => m.unread)).toEqual([true, true, true])
  })

  it('adds to the favorites while any is not one, and removes when all are', async () => {
    const list = [summary(8, { flagged: true }), summary(7)]
    setMessages(list)
    await run(list, 'Adicionar aos favoritos')
    expect(messages().map((m) => m.flagged)).toEqual([true, true])
    await run(messages(), 'Remover dos favoritos')
    expect(srv.argsOf('Email/set')).toEqual([{ mailbox: 'INBOX', ids: [8, 7], flagged: true }, { mailbox: 'INBOX', ids: [8, 7], flagged: false }])
  })

  it.each([
    ['Arquivar', 'INBOX', { moveToRole: 'archive' }, '3 mensagens arquivadas'],
    ['Marcar como spam', 'INBOX', { moveToRole: 'junk' }, '3 mensagens movidas para Spam'],
    ['Excluir', 'INBOX', { destroy: true }, '3 mensagens movidas para a Lixeira'],
    ['Não é spam', 'Junk', { moveToRole: 'inbox' }, '3 mensagens movidas para a Entrada'],
    ['Restaurar', 'Trash', { moveToRole: 'inbox' }, '3 mensagens movidas para a Entrada'],
  ])('%s takes all of them away with one change and one notice', async (label, box, args, said) => {
    const list = three(box)
    setMessages([...list, summary(5, { mailbox: box })])
    await run(list, label)
    expect(srv.argsOf('Email/set')).toEqual([{ mailbox: box, ids: [8, 7, 6], ...args }])
    expect(messages().map((m) => m.id)).toEqual([5])
    expect(toasts().map((t) => t.text)).toEqual([said])
  })

  it('Excluir definitivamente says how many will be gone, and waits for the yes', async () => {
    const list = three('Trash')
    setMessages(list)
    render(() => <Dialogs />)
    await run(list, 'Excluir definitivamente')
    const q = screen.getByRole('dialog')
    expect(q.textContent).toContain('3 mensagens serão apagadas para sempre. Não dá para desfazer.')
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    await settle()
    expect(srv.argsOf('Email/set')).toEqual([])
    await run(list, 'Excluir definitivamente')
    fireEvent.click(screen.getByRole('button', { name: 'Excluir' }))
    await settle()
    expect(srv.argsOf('Email/set')).toEqual([{ mailbox: 'Trash', ids: [8, 7, 6], destroy: true }])
    expect(toasts().map((t) => t.text)).toEqual(['3 mensagens excluídas para sempre'])
  })
})

describe('batchBar', () => {
  const names = (box: string, patch = {}) => batchBar([summary(8, { mailbox: box, ...patch }), summary(7, { mailbox: box, ...patch })]).map((e) => e.label)

  it('offers what can be done to several messages, by folder, and nothing that is turned off', () => {
    expect(names('INBOX')).toEqual(['Marcar como lidas', 'Adicionar aos favoritos', 'Arquivar', 'Mover para…', 'Marcar como spam', 'Excluir'])
    expect(names('INBOX', { unread: false, flagged: true })).toEqual(['Marcar como não lidas', 'Remover dos favoritos', 'Arquivar', 'Mover para…', 'Marcar como spam', 'Excluir'])
    expect(names('Sent')).toEqual(['Marcar como lidas', 'Adicionar aos favoritos', 'Arquivar', 'Mover para…', 'Excluir'])
    expect(names('Junk')).toEqual(['Marcar como lidas', 'Adicionar aos favoritos', 'Mover para…', 'Não é spam', 'Excluir'])
    expect(names('Trash')).toEqual(['Marcar como lidas', 'Adicionar aos favoritos', 'Restaurar', 'Mover para…', 'Excluir definitivamente'])
  })

  it('works for one message too', () => {
    expect(batchBar([summary(8, { unread: false })]).map((e) => e.label)).toEqual(['Marcar como não lida', 'Adicionar aos favoritos', 'Arquivar', 'Mover para…', 'Marcar como spam', 'Excluir'])
  })
})

describe('moveToFolder', () => {
  const two = () => [summary(8), summary(7, { unread: false })]
  const shown = () => screen.getAllByRole('option').map((o) => o.textContent)
  const ask = async (list = two()) => {
    setMessages([...list, summary(5, { mailbox: list[0].mailbox })])
    render(() => <Dialogs />)
    const done = moveToFolder(list)
    await settle()
    return done
  }

  it('offers every folder but the one the messages are in and the drafts, by their names on screen', async () => {
    ask()
    await settle()
    expect(screen.getByRole('dialog').textContent).toContain('Mover para')
    expect(shown()).toEqual(['Enviados', 'Arquivo', 'Spam', 'Lixeira', 'Projetos'])
  })

  it('moves the messages to the folder that is chosen and says where they went', async () => {
    const done = ask()
    await settle()
    fireEvent.click(screen.getByRole('option', { name: 'Projetos' }))
    await done
    await settle()
    expect(srv.argsOf('Email/set')).toEqual([{ mailbox: 'INBOX', ids: [8, 7], moveTo: 'Projetos' }])
    expect(messages().map((m) => m.id)).toEqual([5])
    expect(toasts().map((t) => t.text)).toEqual(['2 mensagens movidas para Projetos'])
  })

  it('says it in the singular for one message, with the name of a system folder as shown', async () => {
    const done = ask([summary(8)])
    await settle()
    fireEvent.click(screen.getByRole('option', { name: 'Arquivo' }))
    await done
    await settle()
    expect(srv.argsOf('Email/set')).toEqual([{ mailbox: 'INBOX', ids: [8], moveTo: 'Archive' }])
    expect(toasts().map((t) => t.text)).toEqual(['Movida para Arquivo'])
  })

  it('moves nothing when the user gives up', async () => {
    const done = ask()
    await settle()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    await done
    expect(srv.calls).toEqual([])
    expect(messages()).toHaveLength(3)
  })

  it('creates the folder that was typed, then moves the messages into it', async () => {
    const list = allBoxes()
    srv.on('Mailbox/create', (a) => { list.push({ id: `INBOX.${a.name}`, name: a.name, total: 0, unread: 0 }); return { ok: true } })
    srv.on('Mailbox/get', () => ({ list: [...list] }))
    const done = ask()
    await settle()
    fireEvent.input(screen.getByLabelText('Buscar pasta'), { target: { value: 'Fiscal 2027' } })
    expect(shown()).toEqual(['Criar a pasta “Fiscal 2027”'])
    fireEvent.click(screen.getByRole('option'))
    await done
    await settle()
    expect(srv.argsOf('Mailbox/create')).toEqual([{ name: 'Fiscal 2027' }])
    // the id is the one the server gave the new folder, not the name that was typed
    expect(srv.argsOf('Email/set')).toEqual([{ mailbox: 'INBOX', ids: [8, 7], moveTo: 'INBOX.Fiscal 2027' }])
    expect(toasts().map((t) => t.text)).toEqual(['2 mensagens movidas para Fiscal 2027'])
    const order = srv.calls.map((c) => c.method)
    expect(order.indexOf('Mailbox/create')).toBeLessThan(order.indexOf('Email/set'))
  })

  it('moves nothing when the folder cannot be created', async () => {
    srv.on('Mailbox/create', () => { throw new Error('já existe uma pasta com esse nome') })
    const done = ask()
    await settle()
    fireEvent.input(screen.getByLabelText('Buscar pasta'), { target: { value: 'Fiscal' } })
    fireEvent.click(screen.getByRole('option', { name: 'Criar a pasta “Fiscal”' }))
    await done
    await settle()
    expect(srv.argsOf('Email/set')).toEqual([])
    expect(messages()).toHaveLength(3)
    expect(toasts().map((t) => [t.text, t.kind])).toEqual([['já existe uma pasta com esse nome', 'error']])
  })

  it('refuses a folder name that cannot be used, before asking the server', async () => {
    const done = ask()
    await settle()
    fireEvent.input(screen.getByLabelText('Buscar pasta'), { target: { value: 'x'.repeat(101) } })
    fireEvent.click(screen.getByRole('option'))
    await done
    await settle()
    expect(srv.calls).toEqual([])
    expect(toasts().map((t) => [t.text, t.kind])).toEqual([['O nome pode ter no máximo 100 caracteres.', 'error']])
  })

  it('says so when the new folder does not show up on the server', async () => {
    srv.on('Mailbox/create', () => ({ ok: true }))
    const done = ask()
    await settle()
    fireEvent.input(screen.getByLabelText('Buscar pasta'), { target: { value: 'Fantasma' } })
    fireEvent.click(screen.getByRole('option'))
    await done
    await settle()
    expect(srv.argsOf('Email/set')).toEqual([])
    expect(toasts().map((t) => [t.text, t.kind])).toEqual([['A pasta foi criada, mas não apareceu na lista. Atualize e tente mover de novo.', 'error']])
  })

  it('does nothing without messages', async () => {
    render(() => <Dialogs />)
    await moveToFolder([])
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('is what "Mover para…" in the menu does', async () => {
    const list = two()
    setMessages(list)
    render(() => <Dialogs />)
    pick(messageMenu(list), 'Mover para…').run!()
    await settle()
    fireEvent.click(screen.getByRole('option', { name: 'Lixeira' }))
    await settle()
    expect(srv.argsOf('Email/set')).toEqual([{ mailbox: 'INBOX', ids: [8, 7], moveTo: 'Trash' }])
  })
})

describe('folderNameProblem', () => {
  it('accepts ordinary names and explains the ones it refuses', () => {
    expect(folderNameProblem('Clientes 2027')).toBeUndefined()
    expect(folderNameProblem('x'.repeat(100))).toBeUndefined()
    expect(folderNameProblem('x'.repeat(101))).toBe('O nome pode ter no máximo 100 caracteres.')
    expect(folderNameProblem('a\tb')).toBe('O nome tem caracteres que não podem ser usados.')
  })
})

describe('folderMenu', () => {
  const box = (id: string) => mailboxes().find((b) => b.id === id)!
  const told = () => toasts().map((t) => [t.text, t.kind])
  /** Opens a folder as the app does: its messages in the list. */
  const inFolder = (id: string, list = [summary(8, { mailbox: id }), summary(7, { mailbox: id, unread: false })]) => {
    setView({ mailbox: id, title: id })
    setMessages(list)
    setTotal(list.length)
  }
  beforeEach(() => {
    srv.on('Mailbox/markAllRead', () => ({ ok: true }))
    srv.on('Mailbox/empty', () => ({ ok: true }))
    srv.on('Email/query', () => ({ ids: [], total: 0 }))
    srv.on('Email/get', () => ({ list: [] }))
  })

  it.each([
    ['INBOX', ['Marcar todas como lidas']],
    ['Projetos', ['Marcar todas como lidas', '—', 'Nova subpasta…', 'Renomear…', '—', 'Excluir pasta…']],
    ['Sent', ['Marcar todas como lidas']],
    ['Trash', ['Marcar todas como lidas', '—', 'Esvaziar Lixeira']],
    ['Junk', ['Marcar todas como lidas', '—', 'Esvaziar Spam']],
  ])('in %s offers %j', (id, want) => {
    expect(labels(folderMenu(box(id)))).toEqual(want)
  })

  it('has nothing to mark in a folder with no unread message, and nothing to empty in an empty one', () => {
    setMailboxes(allBoxes().map((b) => (b.id === 'Trash' ? { ...b, total: 0, unread: 0 } : b)))
    const menu = folderMenu(box('Trash'))
    expect(pick(menu, 'Marcar todas como lidas').disabled).toBe(true)
    expect(pick(menu, 'Esvaziar Lixeira').disabled).toBe(true)
    expect(pick(folderMenu(box('INBOX')), 'Marcar todas como lidas').disabled).toBeFalsy()
    expect(pick(folderMenu(box('Junk')), 'Esvaziar Spam').disabled).toBeFalsy()
    expect(pick(folderMenu(box('Junk')), 'Esvaziar Spam').danger).toBe(true)
  })

  it('marks every message of the open folder as read, on the screen and on the server', async () => {
    setSelected(messages()[0])
    await pick(folderMenu(box('INBOX')), 'Marcar todas como lidas').run!()
    await settle()
    expect(srv.argsOf('Mailbox/markAllRead')).toEqual([{ mailbox: 'INBOX' }])
    expect(messages().map((m) => m.unread)).toEqual([false, false, false])
    expect(selected()!.unread).toBe(false)
    expect(box('INBOX').unread).toBe(0)
    expect(told()).toEqual([['Todas as mensagens marcadas como lidas', 'info']])
  })

  it('marks a folder that is not the open one without touching the list', async () => {
    setMailboxes(allBoxes().map((b) => (b.id === 'Projetos' ? { ...b, unread: 4 } : b)))
    await pick(folderMenu(box('Projetos')), 'Marcar todas como lidas').run!()
    await settle()
    expect(srv.argsOf('Mailbox/markAllRead')).toEqual([{ mailbox: 'Projetos' }])
    expect(box('Projetos').unread).toBe(0)
    expect(box('INBOX').unread).toBe(2)
    expect(messages().map((m) => m.unread)).toEqual([true, false, true])
  })

  it('reads the list again when only unread messages are shown, since none is left', async () => {
    setView({ mailbox: 'INBOX', title: 'Entrada', unread: true })
    await pick(folderMenu(box('INBOX')), 'Marcar todas como lidas').run!()
    await settle()
    expect(srv.argsOf('Email/query')).toHaveLength(1)
    expect(messages()).toEqual([])
  })

  it('says so and reads everything again when marking fails', async () => {
    srv.on('Mailbox/markAllRead', () => { throw new Error('servidor fora do ar') })
    await pick(folderMenu(box('INBOX')), 'Marcar todas como lidas').run!()
    await settle()
    expect(told()).toEqual([['servidor fora do ar', 'error']])
    expect(srv.argsOf('Email/query')).toHaveLength(1)
    expect(srv.argsOf('Mailbox/get')).toHaveLength(1)
  })

  it('an action on a folder is not undone, and takes the place of one that could be', async () => {
    srv.on('Email/set', (a) => ({ ok: true, moved: { mailbox: 'Archive', ids: a.ids } }))
    await pick(messageMenu(messages()[0]), 'Arquivar').run!()
    await settle()
    expect(canUndo()).toBe(true)
    await pick(folderMenu(box('INBOX')), 'Marcar todas como lidas').run!()
    await settle()
    expect(canUndo()).toBe(false)
    expect(toasts().some((t) => t.action)).toBe(false)
  })

  it.each([
    ['Trash', 'Esvaziar Lixeira', 'Esvaziar a Lixeira?', 'Lixeira esvaziada'],
    ['Junk', 'Esvaziar Spam', 'Esvaziar o Spam?', 'Spam esvaziado'],
  ])('empties %s only after a yes', async (id, label, question, done) => {
    render(() => <Dialogs />)
    inFolder(id)
    setSelected(messages()[0])
    const going = pick(folderMenu(box(id)), label).run!()
    const dialog = await screen.findByRole('dialog', { name: question })
    expect(dialog.textContent).toContain('para sempre')
    expect(srv.argsOf('Mailbox/empty')).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Esvaziar' }))
    await going
    await settle()
    expect(srv.argsOf('Mailbox/empty')).toEqual([{ mailbox: id }])
    expect(messages()).toEqual([])
    expect(total()).toBe(0)
    expect(selected()).toBe(null)
    expect(box(id).total).toBe(0)
    expect(told()).toEqual([[done, 'info']])
  })

  it('emptying the trash leaves nothing to undo: the message deleted just before is gone with the rest', async () => {
    render(() => <Dialogs />)
    srv.on('Email/set', (a) => ({ ok: true, moved: { mailbox: 'Trash', ids: a.ids } }))
    await pick(messageMenu(messages()[0]), 'Excluir').run!()
    await settle()
    expect(canUndo()).toBe(true)
    const going = pick(folderMenu(box('Trash')), 'Esvaziar Lixeira').run!()
    await screen.findByRole('dialog')
    fireEvent.click(screen.getByRole('button', { name: 'Esvaziar' }))
    await going
    await settle()
    expect(canUndo()).toBe(false)
    expect(toasts().some((t) => t.action)).toBe(false)
  })

  it('says how many messages will be lost', async () => {
    render(() => <Dialogs />)
    setMailboxes(allBoxes().map((b) => (b.id === 'Trash' ? { ...b, total: 12 } : b)))
    pick(folderMenu(box('Trash')), 'Esvaziar Lixeira').run!()
    expect((await screen.findByRole('dialog')).textContent).toContain('12 mensagens serão apagadas para sempre')
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    await settle()
    setMailboxes(allBoxes())
    pick(folderMenu(box('Trash')), 'Esvaziar Lixeira').run!()
    expect((await screen.findByRole('dialog')).textContent).toContain('1 mensagem será apagada para sempre')
  })

  it('empties nothing on a no', async () => {
    render(() => <Dialogs />)
    inFolder('Trash')
    const going = pick(folderMenu(box('Trash')), 'Esvaziar Lixeira').run!()
    await screen.findByRole('dialog')
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    await going
    await settle()
    expect(srv.argsOf('Mailbox/empty')).toEqual([])
    expect(messages()).toHaveLength(2)
    expect(told()).toEqual([])
  })

  it('leaves the list alone when the folder emptied is not the open one', async () => {
    render(() => <Dialogs />)
    const going = pick(folderMenu(box('Trash')), 'Esvaziar Lixeira').run!()
    await screen.findByRole('dialog')
    fireEvent.click(screen.getByRole('button', { name: 'Esvaziar' }))
    await going
    await settle()
    expect(srv.argsOf('Mailbox/empty')).toEqual([{ mailbox: 'Trash' }])
    expect(messages()).toHaveLength(3)
    expect(box('Trash').total).toBe(0)
  })

  it('says so and reads everything again when emptying fails', async () => {
    render(() => <Dialogs />)
    srv.on('Mailbox/empty', () => { throw new Error('só a Lixeira e o Spam podem ser esvaziados') })
    inFolder('Trash')
    const going = pick(folderMenu(box('Trash')), 'Esvaziar Lixeira').run!()
    await screen.findByRole('dialog')
    fireEvent.click(screen.getByRole('button', { name: 'Esvaziar' }))
    await going
    await settle()
    expect(told()).toEqual([['só a Lixeira e o Spam podem ser esvaziados', 'error']])
    expect(box('Trash').total).toBe(1)
    expect(srv.argsOf('Email/query')).toHaveLength(1)
    expect(srv.argsOf('Mailbox/get')).toHaveLength(1)
  })
})

describe('folderMenu: folders of the user', () => {
  const box = (id: string) => mailboxes().find((b) => b.id === id)!
  const told = () => toasts().map((t) => [t.text, t.kind])
  const nested = () => [...allBoxes(), { id: 'Projetos/2026', name: '2026', parent: 'Projetos', total: 4, unread: 1 }]
  const choose = (id: string, label: string) => pick(folderMenu(box(id)), label).run!() as unknown as Promise<void>
  const field = () => screen.getByRole('textbox') as HTMLInputElement
  const answer = async (value: string, button: string) => {
    fireEvent.input(field(), { target: { value } })
    fireEvent.click(screen.getByRole('button', { name: button }))
  }
  beforeEach(() => {
    render(() => <Dialogs />)
    srv.on('Mailbox/create', () => ({ ok: true }))
    srv.on('Mailbox/rename', (a) => ({ ok: true, id: a.name }))
    srv.on('Mailbox/delete', () => ({ ok: true }))
    srv.on('Email/query', () => ({ ids: [], total: 0 }))
    srv.on('Email/get', () => ({ list: [] }))
  })

  it('a folder with folders inside cannot be deleted, and says why', () => {
    setMailboxes(nested())
    const del = pick(folderMenu(box('Projetos')), 'Excluir pasta…')
    expect([del.disabled, del.hint, del.danger]).toEqual([true, 'Exclua as subpastas antes', true])
    const inner = pick(folderMenu(box('Projetos/2026')), 'Excluir pasta…')
    expect([inner.disabled, inner.hint]).toEqual([false, undefined])
  })

  it('creates a folder inside the one chosen', async () => {
    const going = choose('Projetos', 'Nova subpasta…')
    const dialog = await screen.findByRole('dialog', { name: 'Nova subpasta' })
    expect(dialog.textContent).toContain('Dentro de “Projetos”')
    await answer(' Notas ', 'Criar')
    await going
    await settle()
    expect(srv.argsOf('Mailbox/create')).toEqual([{ name: 'Notas', parent: 'Projetos' }])
    expect(srv.argsOf('Mailbox/get')).toHaveLength(1)
    expect(told()).toEqual([['Pasta criada', 'info']])
  })

  it('checks the name of the new folder before asking the server', async () => {
    const going = choose('Projetos', 'Nova subpasta…')
    await screen.findByRole('dialog')
    await answer('a'.repeat(101), 'Criar')
    expect(screen.getByRole('alert').textContent).toBe('O nome pode ter no máximo 100 caracteres.')
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    await going
    expect(srv.argsOf('Mailbox/create')).toEqual([])
    expect(told()).toEqual([])
  })

  it('says what the server said when the folder cannot be created', async () => {
    srv.on('Mailbox/create', () => { throw new Error('este servidor de email não aceita subpastas') })
    const going = choose('Projetos', 'Nova subpasta…')
    await screen.findByRole('dialog')
    await answer('Notas', 'Criar')
    await going
    await settle()
    expect(told()).toEqual([['este servidor de email não aceita subpastas', 'error']])
  })

  it('renames a folder, starting from the name it has', async () => {
    const going = choose('Projetos', 'Renomear…')
    await screen.findByRole('dialog', { name: 'Renomear pasta' })
    expect(field().value).toBe('Projetos')
    await answer('Obras', 'Renomear')
    await going
    await settle()
    expect(srv.argsOf('Mailbox/rename')).toEqual([{ mailbox: 'Projetos', name: 'Obras' }])
    expect(srv.argsOf('Mailbox/get')).toHaveLength(1)
    expect(told()).toEqual([['Pasta renomeada', 'info']])
    expect(view().mailbox).toBe('INBOX') // the open folder was another: it stays
  })

  it('asks the server for nothing when the name is the same, or the user gives up', async () => {
    let going = choose('Projetos', 'Renomear…')
    await screen.findByRole('dialog')
    await answer('Projetos', 'Renomear')
    await going
    going = choose('Projetos', 'Renomear…')
    await screen.findByRole('dialog')
    await answer('Obras', 'Cancelar')
    await going
    await settle()
    expect(srv.argsOf('Mailbox/rename')).toEqual([])
    expect(told()).toEqual([])
  })

  it('a renamed folder that is open stays open, under its new name', async () => {
    setView({ mailbox: 'Projetos', title: 'Projetos' })
    const going = choose('Projetos', 'Renomear…')
    await screen.findByRole('dialog')
    await answer('Obras', 'Renomear')
    await going
    await settle()
    expect(view()).toEqual({ mailbox: 'Obras', title: 'Obras' })
    expect(srv.argsOf('Email/query')).toEqual([expect.objectContaining({ mailbox: 'Obras' })])
  })

  it('a folder inside the renamed one stays open too: its id changes with the one above', async () => {
    setMailboxes(nested())
    srv.on('Mailbox/rename', () => ({ ok: true, id: 'Obras' }))
    setView({ mailbox: 'Projetos/2026', title: '2026' })
    const going = choose('Projetos', 'Renomear…')
    await screen.findByRole('dialog')
    await answer('Obras', 'Renomear')
    await going
    await settle()
    expect(view()).toEqual({ mailbox: 'Obras/2026', title: '2026' })
  })

  it.each([
    ['no id', { ok: true }],
    ['an id that is not text', { ok: true, id: 7 }],
    ['an empty id', { ok: true, id: '' }],
  ])('goes to the inbox when the answer of the rename has %s', async (_why, res) => {
    srv.on('Mailbox/rename', () => res)
    setView({ mailbox: 'Projetos', title: 'Projetos' })
    const going = choose('Projetos', 'Renomear…')
    await screen.findByRole('dialog')
    await answer('Obras', 'Renomear')
    await going
    await settle()
    expect(view()).toEqual({ mailbox: 'INBOX', title: 'Entrada' })
    expect(told()).toEqual([['Pasta renomeada', 'info']])
  })

  it('says so when the rename fails, and the folder stays as it was', async () => {
    srv.on('Mailbox/rename', () => { throw new Error('já existe uma pasta com esse nome') })
    setView({ mailbox: 'Projetos', title: 'Projetos' })
    const going = choose('Projetos', 'Renomear…')
    await screen.findByRole('dialog')
    await answer('Arquivo', 'Renomear')
    await going
    await settle()
    expect(told()).toEqual([['já existe uma pasta com esse nome', 'error']])
    expect(view().mailbox).toBe('Projetos')
  })

  it('deletes a folder only after a yes that says what will be lost', async () => {
    setMailboxes(nested())
    const going = choose('Projetos/2026', 'Excluir pasta…')
    const dialog = await screen.findByRole('dialog', { name: 'Excluir a pasta “2026”?' })
    expect(dialog.textContent).toContain('A pasta e as 4 mensagens dentro dela serão apagadas para sempre. Não dá para desfazer.')
    expect(srv.argsOf('Mailbox/delete')).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Excluir' }))
    await going
    await settle()
    expect(srv.argsOf('Mailbox/delete')).toEqual([{ mailbox: 'Projetos/2026' }])
    expect(srv.argsOf('Mailbox/get')).toHaveLength(1)
    expect(told()).toEqual([['Pasta excluída', 'info']])
    expect(view().mailbox).toBe('INBOX')
    expect(srv.argsOf('Email/query')).toEqual([]) // the open folder was another: its list is not read again
  })

  it.each([
    [1, 'A pasta e a mensagem dentro dela serão apagadas para sempre.'],
    [0, 'A pasta está vazia e será apagada.'],
  ])('with %i messages the question says: %s', async (n, text) => {
    setMailboxes(allBoxes().map((b) => (b.id === 'Projetos' ? { ...b, total: n } : b)))
    choose('Projetos', 'Excluir pasta…')
    expect((await screen.findByRole('dialog')).textContent).toContain(text)
  })

  it('deletes nothing on a no', async () => {
    const going = choose('Projetos', 'Excluir pasta…')
    await screen.findByRole('dialog')
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    await going
    await settle()
    expect(srv.argsOf('Mailbox/delete')).toEqual([])
    expect(told()).toEqual([])
  })

  it('leaves a deleted folder that was open, for the inbox, and keeps nothing to undo there', async () => {
    srv.on('Email/set', (a) => ({ ok: true, moved: { mailbox: 'Projetos', ids: a.ids } }))
    await pick(messageMenu(messages()[0]), 'Arquivar').run!()
    await settle()
    expect(canUndo()).toBe(true)
    setView({ mailbox: 'Projetos', title: 'Projetos' })
    const going = choose('Projetos', 'Excluir pasta…')
    await screen.findByRole('dialog')
    fireEvent.click(screen.getByRole('button', { name: 'Excluir' }))
    await going
    await settle()
    expect(view()).toEqual({ mailbox: 'INBOX', title: 'Entrada' })
    expect(canUndo()).toBe(false)
  })

  it('says so when the delete fails, and stays where it was', async () => {
    srv.on('Mailbox/delete', () => { throw new Error('a pasta tem subpastas: exclua as subpastas antes') })
    setView({ mailbox: 'Projetos', title: 'Projetos' })
    const going = choose('Projetos', 'Excluir pasta…')
    await screen.findByRole('dialog')
    fireEvent.click(screen.getByRole('button', { name: 'Excluir' }))
    await going
    await settle()
    expect(told()).toEqual([['a pasta tem subpastas: exclua as subpastas antes', 'error']])
    expect(view().mailbox).toBe('Projetos')
    expect(srv.argsOf('Mailbox/get')).toHaveLength(1)
  })
})

describe('messageMenu: more', () => {
  const told = () => toasts().map((t) => [t.text, t.kind])
  const more = (m = messages()[1]) => pick(messageMenu(m), 'Mais').items!
  const choose = (label: string, m = messages()[1]) => more(m).find((e) => e.label === label)!
  /** Answers GET /api/raw with these bytes; everything else goes to the fake server. */
  const rawIs = (bytes: Uint8Array | null, status = 200) => {
    const asked: string[] = []
    const rest = globalThis.fetch
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (!String(url).startsWith('/api/raw')) return rest(url, init)
      asked.push(url)
      if (!bytes) throw new TypeError('network down')
      return { ok: status === 200, status, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) } as Response
    })
    return asked
  }

  it('is a submenu with what is done now and then, for one message', () => {
    const it = pick(messageMenu(messages()[1]), 'Mais')
    expect(it.run).toBeUndefined()
    expect(it.items!.map((e) => e.label)).toEqual(['Copiar endereço do remetente', 'Baixar mensagem (.eml)', 'Ver código-fonte', 'Imprimir'])
    expect(it.items!.every((e) => e.icon && !e.danger)).toBe(true)
  })

  it('is there in every folder, drafts included', () => {
    for (const box of ['Drafts', 'Sent', 'Trash', 'Junk', 'Projetos']) expect(labels(messageMenu(inBox(box))).slice(-2), box).toEqual(['—', 'Mais'])
  })

  it('is turned off for several messages, with no submenu to open', () => {
    const it = pick(messageMenu([summary(8), summary(7)]), 'Mais')
    expect([it.disabled, it.hint, it.items]).toEqual([true, 'Só com uma mensagem selecionada', undefined])
  })

  it('copies the address of the sender, not the name', async () => {
    const writeText = vi.fn(async () => {})
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    await choose('Copiar endereço do remetente').run!()
    expect(writeText.mock.calls).toEqual([['ana@roosty.test']])
    expect(told()).toEqual([['Endereço copiado', 'info']])
  })

  it.each([
    ['the browser refuses', { writeText: async () => { throw new Error('denied') } }],
    ['the browser has no clipboard', undefined],
  ])('says so when %s', async (_why, clipboard) => {
    vi.stubGlobal('navigator', { ...navigator, clipboard })
    await choose('Copiar endereço do remetente').run!()
    expect(told()).toEqual([['Não foi possível copiar o endereço', 'error']])
  })

  it('has no address to copy in a message without sender', () => {
    const it = choose('Copiar endereço do remetente', summary(7, { from: [] }))
    expect(it.disabled).toBe(true)
  })

  it('downloads the message from the server, as a file', async () => {
    const clicked: { href: string | null; download: string | null; onPage: boolean }[] = []
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push({ href: this.getAttribute('href'), download: this.getAttribute('download'), onPage: this.isConnected })
    })
    await choose('Baixar mensagem (.eml)', summary(7, { mailbox: 'Projetos & mais' })).run!()
    click.mockRestore()
    expect(clicked).toEqual([{ href: '/api/raw?m=Projetos%20%26%20mais&id=7', download: '', onPage: true }])
    expect(document.querySelector('a[href^="/api/raw"]')).toBeNull() // and leaves nothing behind
  })

  it('shows the source of the message as text', async () => {
    render(() => <Dialogs />)
    const source = 'Subject: Assunto 7\r\n\r\n<script>alert(1)</script> ação'
    const asked = rawIs(new TextEncoder().encode(source))
    await choose('Ver código-fonte').run!()
    const d = await screen.findByRole('dialog', { name: 'Código-fonte da mensagem' })
    expect(asked).toEqual(['/api/raw?m=INBOX&id=7'])
    expect(d.querySelector('pre')!.textContent).toBe(source)
    expect(d.querySelector('script')).toBeNull()
    expect(d.querySelector('.dialog-text')).toBeNull()
    expect(screen.getByRole('button', { name: 'Baixar .eml' })).toBeTruthy()
  })

  it('shows bytes that are not valid text without failing', async () => {
    render(() => <Dialogs />)
    rawIs(new Uint8Array([0x4f, 0x69, 0xff, 0xfe, 0x21]))
    await choose('Ver código-fonte').run!()
    expect((await screen.findByRole('dialog')).querySelector('pre')!.textContent).toBe('Oi\ufffd\ufffd!')
  })

  it('shows only the start of a very long message, and says so', async () => {
    render(() => <Dialogs />)
    rawIs(new TextEncoder().encode('a'.repeat(300 * 1024) + 'FIM'))
    await choose('Ver código-fonte').run!()
    const d = await screen.findByRole('dialog')
    expect(d.querySelector('pre')!.textContent).toHaveLength(256 * 1024)
    expect(d.querySelector('.dialog-text')!.textContent).toBe('A mensagem é longa: aqui estão os primeiros 256 KB. Baixe o arquivo .eml para ver tudo.')
  })

  it.each([
    ['the server refuses', new Uint8Array(), 404],
    ['there is no connection', null, 200],
  ])('says so when %s, and opens nothing', async (_why, bytes, status) => {
    render(() => <Dialogs />)
    rawIs(bytes, status)
    await choose('Ver código-fonte').run!()
    await settle()
    expect(told()).toEqual([['Não foi possível carregar o código-fonte da mensagem', 'error']])
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('messageMenu: printing', () => {
  const told = () => toasts().map((t) => [t.text, t.kind])
  const print = () => pick(messageMenu(messages()[1]), 'Mais').items!.find((e) => e.label === 'Imprimir')!.run!() as unknown as Promise<void>
  let printed: ReturnType<typeof vi.fn>
  beforeEach(() => {
    printed = vi.fn()
    vi.stubGlobal('print', printed)
    setFrameDrawn(false)
  })
  afterEach(() => {
    vi.useRealTimers()
    document.querySelectorAll('.mail-frame').forEach((f) => f.remove())
  })
  /** The reader's frame, as it is on the page while a message is open. */
  const frame = () => document.body.appendChild(Object.assign(document.createElement('iframe'), { className: 'mail-frame' }))

  it('prints the open message as it is', async () => {
    setSelected(messages()[1])
    setBody(bodyOf(messages()[1]))
    await print()
    expect(printed).toHaveBeenCalledTimes(1)
    expect(srv.argsOf('Email/body')).toEqual([])
  })

  it('opens the message first when it is not the open one', async () => {
    setSelected(messages()[0])
    setBody(bodyOf(messages()[0]))
    await print()
    expect(srv.argsOf('Email/body')).toEqual([expect.objectContaining({ mailbox: 'INBOX', id: 7 })])
    expect(selected()!.id).toBe(7)
    expect(body()).not.toBeNull()
    expect(printed).toHaveBeenCalledTimes(1)
  })

  it('prints nothing when the message cannot be opened', async () => {
    srv.on('Email/body', () => { throw new Error('mensagem não encontrada') })
    await print()
    expect(printed).not.toHaveBeenCalled()
    expect(told()).toEqual([['mensagem não encontrada', 'error']])
  })

  it('prints nothing when the user went to another message while it was opening', async () => {
    const going = print()
    setSelected(messages()[2])
    setBody(bodyOf(messages()[2])) // the other message is open and drawn: it is not the one to print
    await going
    await settle()
    expect(printed).not.toHaveBeenCalled()
  })

  it('waits for the reader to draw the message before printing', async () => {
    setSelected(messages()[1])
    setBody(bodyOf(messages()[1]))
    frame()
    const going = print()
    await settle()
    expect(printed).not.toHaveBeenCalled()
    setFrameDrawn(true)
    await going
    expect(printed).toHaveBeenCalledTimes(1)
  })

  it('does not wait for ever: after three seconds it prints what there is', async () => {
    vi.useFakeTimers()
    setSelected(messages()[1])
    setBody(bodyOf(messages()[1]))
    frame()
    const going = print()
    await vi.advanceTimersByTimeAsync(2900)
    expect(printed).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(200)
    await going
    expect(printed).toHaveBeenCalledTimes(1)
    expect(frameDrawn()).toBe(false)
  })
})

describe('messageMenu: a draft', () => {
  const draft = () => summary(12, { mailbox: 'Drafts', subject: 'Proposta', unread: false })

  it('is continued from the menu: the draft opens, then the composer with it', async () => {
    pick(messageMenu(draft()), 'Continuar escrevendo').run!()
    await settle()
    expect(srv.argsOf('Email/body')).toEqual([{ mailbox: 'Drafts', id: 12, allowRemote: false }])
    expect([selected()?.id, composer()?.replaceDraft]).toEqual([12, 12])
  })

  it('is not offered for several at once, nor outside the Drafts folder', () => {
    expect(pick(messageMenu([draft(), summary(13, { mailbox: 'Drafts' })]), 'Continuar escrevendo').disabled).toBe(true)
    expect(labels(messageMenu(summary(7)))).not.toContain('Continuar escrevendo')
  })

  it('opens no composer when the draft could not be opened', async () => {
    srv.on('Email/body', () => { throw new Error('mensagem não encontrada') })
    pick(messageMenu(draft()), 'Continuar escrevendo').run!()
    await settle()
    expect(composer()).toBeNull()
  })
})
