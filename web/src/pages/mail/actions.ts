import { askChoice, askConfirm, askText, showText } from '../../components/Dialog'
import type { MenuEntry, MenuItem } from '../../components/Menu'
import { batch, type Mailbox, type Summary } from '../../lib/api'
import { rawHref } from '../../lib/attachments'
import { toast } from '../../lib/state'
import { openComposer } from './Composer'
import { body, emptyMailbox, forgetUndo, frameDrawn, loadMailboxes, mailboxes, markAllRead, moveMany, openMessage, openView, ROLE_ICON, ROLE_LABEL, selected, setFlagMany, view } from './store'

// What can be done with messages, one or several, and the menu that offers
// it. The rules by folder are in section 6 of the backlog: each folder shows
// only what makes sense there.

const roleOf = (m: Summary) => mailboxes().find((b) => b.id === m.mailbox)?.role

/** "Mensagem arquivada" for one, "3 mensagens arquivadas" for more. */
const said = (n: number, one: string, many: string) => (n === 1 ? one : `${n} mensagens ${many}`)

export const archive = (list: Summary[]) => moveMany(list, 'archive', said(list.length, 'Mensagem arquivada', 'arquivadas'))
export const markJunk = (list: Summary[]) => moveMany(list, 'junk', said(list.length, 'Movida para Spam', 'movidas para Spam'))
export const toInbox = (list: Summary[]) => moveMany(list, 'inbox', said(list.length, 'Movida para a Entrada', 'movidas para a Entrada'))

/** Deletes messages: to the Trash, or for good when they are already there, after asking. */
export async function deleteMessages(list: Summary[]) {
  if (!list.length) return
  const n = list.length
  if (roleOf(list[0]) !== 'trash') return moveMany(list, 'destroy', said(n, 'Movida para a Lixeira', 'movidas para a Lixeira'))
  const what = n === 1 ? `“${list[0].subject || '(sem assunto)'}” será apagada` : `${n} mensagens serão apagadas`
  const yes = await askConfirm({
    title: 'Excluir definitivamente?',
    message: `${what} para sempre. Não dá para desfazer.`,
    confirm: 'Excluir', danger: true,
  })
  if (yes) await moveMany(list, 'destroy', said(n, 'Mensagem excluída para sempre', 'excluídas para sempre'))
}
export const deleteMessage = (m: Summary) => deleteMessages([m])

/** What is wrong with a folder name, in words for the user. The server checks again. */
export function folderNameProblem(name: string) {
  if (name.length > 100) return 'O nome pode ter no máximo 100 caracteres.'
  if (/[\u0000-\u001f\u007f]/.test(name)) return 'O nome tem caracteres que não podem ser usados.'
}

/** Asks for a folder, which can be a new one, and moves the messages there. */
export async function moveToFolder(list: Summary[]) {
  if (!list.length) return
  const name = (b: { name: string; role?: string }) => (b.role && ROLE_LABEL[b.role]) || b.name
  const answer = await askChoice({
    title: 'Mover para', label: 'Buscar pasta', placeholder: 'Nome da pasta',
    options: mailboxes()
      .filter((b) => b.id !== list[0].mailbox && b.role !== 'drafts')
      .map((b) => ({ id: b.id, label: name(b), icon: (b.role && ROLE_ICON[b.role]) || 'folder' })),
    empty: 'Nenhuma pasta com esse nome.',
    create: (text) => `Criar a pasta “${text}”`,
  })
  if (!answer) return
  let dest = 'id' in answer ? mailboxes().find((b) => b.id === answer.id) : undefined
  if ('create' in answer) {
    const problem = folderNameProblem(answer.create)
    if (problem) return toast(problem, 'error')
    try {
      await batch([['Mailbox/create', { name: answer.create }, 'c']])
    } catch (e) {
      return toast((e as Error).message, 'error')
    }
    // The server decides the id of the new folder (some put a prefix on it), so it is read back.
    await loadMailboxes()
    dest = mailboxes().find((b) => !b.role && b.name === answer.create)
    if (!dest) return toast('A pasta foi criada, mas não apareceu na lista. Atualize e tente mover de novo.', 'error')
  }
  if (!dest) return
  await moveMany(list, { mailbox: dest.id }, said(list.length, `Movida para ${name(dest)}`, `movidas para ${name(dest)}`))
}

/** Opens the message if it is not the one on screen, then the composer about it. */
async function compose(m: Summary, mode: 'reply' | 'replyAll' | 'forward' | 'draft') {
  const open = () => selected()?.id === m.id && selected()?.mailbox === m.mailbox && !!body()
  if (!open()) await openMessage(m)
  if (open()) openComposer(mode) // not when it failed to open: there would be nothing to quote
}

// ---- now and then: the address of the sender, the message as a file, its source ----

async function copySender(m: Summary) {
  try {
    await navigator.clipboard.writeText(m.from[0].email)
    toast('Endereço copiado')
  } catch {
    toast('Não foi possível copiar o endereço', 'error')
  }
}

/** Saves the message as the mail server has it. The link is clicked for the user, so the browser treats it as any download. */
function downloadRaw(m: Summary) {
  const a = document.createElement('a')
  a.href = rawHref(m.mailbox, m.id)
  a.download = ''
  a.hidden = true
  document.body.append(a)
  a.click()
  a.remove()
}

const SOURCE_SHOWN = 256 * 1024 // bytes: more than that makes the page slow, and the file has it all

/** Shows the message as it was sent, headers included. Whatever is in it is shown as text. */
async function viewSource(m: Summary) {
  let bytes: ArrayBuffer
  try {
    const res = await fetch(rawHref(m.mailbox, m.id), { credentials: 'same-origin' })
    if (!res.ok) throw new Error(String(res.status))
    bytes = await res.arrayBuffer()
  } catch {
    toast('Não foi possível carregar o código-fonte da mensagem', 'error')
    return
  }
  const long = bytes.byteLength > SOURCE_SHOWN
  void showText({
    title: 'Código-fonte da mensagem',
    text: new TextDecoder('utf-8').decode(long ? bytes.slice(0, SOURCE_SHOWN) : bytes),
    note: long ? `A mensagem é longa: aqui estão os primeiros ${SOURCE_SHOWN / 1024} KB. Baixe o arquivo .eml para ver tudo.` : undefined,
    action: { label: 'Baixar .eml', run: () => downloadRaw(m) },
  })
}

const PRINT_WAIT = 3000 // ms: how long printing waits for the reader to draw the message

/** Prints a message: opens it if it is not the open one, and waits for the reader to have it on the screen. The print styles leave only the message on the page. */
async function printMessage(m: Summary) {
  if (selected()?.id !== m.id || !body()) await openMessage(m)
  if (selected()?.id !== m.id || !body()) return // it did not open, or the user went somewhere else
  if (document.querySelector('.mail-frame')) {
    const until = Date.now() + PRINT_WAIT
    while (!frameDrawn() && Date.now() < until) await new Promise((r) => setTimeout(r, 50))
  }
  window.print()
}

/** Shown at the top of the menu when it is about more than one message. */
export const menuTitle = (list: Summary[]) => (list.length > 1 ? `${list.length} mensagens` : undefined)

function groups(list: Summary[]): MenuItem[][] {
  const m = list[0]
  const many = list.length > 1
  const role = roleOf(m)
  const s = many ? 's' : ''
  const single = (it: MenuItem): MenuItem => (many ? { ...it, run: undefined, items: undefined, disabled: true, hint: 'Só com uma mensagem selecionada' } : it)
  const anyUnread = list.some((x) => x.unread)
  const allFlagged = list.every((x) => x.flagged)
  const organize: MenuItem[] = []
  const move: MenuItem = { id: 'move', label: 'Mover para…', icon: 'folder', shortcut: 'v', run: () => moveToFolder(list) }
  if (role === 'trash') {
    organize.push({ id: 'restore', label: 'Restaurar', icon: 'inbox', run: () => toInbox(list) })
    organize.push(move)
    organize.push({ id: 'destroy', label: 'Excluir definitivamente', icon: 'trash', danger: true, run: () => deleteMessages(list) })
  } else {
    if (role !== 'archive' && role !== 'drafts' && role !== 'junk') {
      organize.push({ id: 'archive', label: 'Arquivar', icon: 'archive', shortcut: 'e', run: () => archive(list) })
    }
    if (role !== 'drafts') organize.push(move)
    if (role === 'junk') organize.push({ id: 'not-junk', label: 'Não é spam', icon: 'inbox', run: () => toInbox(list) })
    else if (role !== 'sent' && role !== 'drafts') {
      organize.push({ id: 'junk', label: 'Marcar como spam', icon: 'alert', shortcut: '!', run: () => markJunk(list) })
    }
    organize.push({ id: 'delete', label: 'Excluir', icon: 'trash', shortcut: '#', run: () => deleteMessages(list) })
  }
  return [
    [single({ id: 'open', label: 'Abrir', icon: 'mailOpen', shortcut: 'Enter', run: () => openMessage(m) })],
    role === 'drafts' ? [single({ id: 'edit', label: 'Continuar escrevendo', icon: 'pencil', run: () => compose(m, 'draft') })] : [
      single({ id: 'reply', label: 'Responder', icon: 'reply', shortcut: 'r', run: () => compose(m, 'reply') }),
      single({ id: 'reply-all', label: 'Responder a todos', icon: 'replyAll', shortcut: 'a', run: () => compose(m, 'replyAll') }),
      single({ id: 'forward', label: 'Encaminhar', icon: 'forward', shortcut: 'f', run: () => compose(m, 'forward') }),
    ],
    [
      anyUnread
        ? { id: 'read', label: `Marcar como lida${s}`, icon: 'mailOpen', run: () => setFlagMany(list, 'seen', true) }
        : { id: 'unread', label: `Marcar como não lida${s}`, icon: 'mail', run: () => setFlagMany(list, 'seen', false) },
      allFlagged
        ? { id: 'unflag', label: 'Remover dos favoritos', icon: 'star', shortcut: 's', run: () => setFlagMany(list, 'flagged', false) }
        : { id: 'flag', label: 'Adicionar aos favoritos', icon: 'star', shortcut: 's', run: () => setFlagMany(list, 'flagged', true) },
    ],
    organize,
    [single({
      id: 'more', label: 'Mais', icon: 'more', items: [
        { id: 'copy-sender', label: 'Copiar endereço do remetente', icon: 'users', disabled: !m.from[0]?.email, run: () => copySender(m) },
        { id: 'download', label: 'Baixar mensagem (.eml)', icon: 'file', run: () => downloadRaw(m) },
        { id: 'source', label: 'Ver código-fonte', icon: 'globe', run: () => viewSource(m) },
        { id: 'print', label: 'Imprimir', icon: 'printer', run: () => printMessage(m) },
      ],
    })],
  ]
}

/** The context menu of one message, or of several picked in the list. */
export function messageMenu(about: Summary | Summary[]): MenuEntry[] {
  const list = Array.isArray(about) ? about : [about]
  if (!list.length) return []
  return groups(list).filter((g) => g.length).flatMap((g, i) => (i ? ['separator' as const, ...g] : g))
}

/** The actions of the bar shown over the list while messages are picked: marking and organizing. */
export function batchBar(list: Summary[]): MenuItem[] {
  return list.length ? groups(list).slice(2, 4).flat() : []
}

// ---- a whole folder ----

/** Empties the Trash or the Spam folder, after a yes: the messages are gone for good. */
async function emptyFolder(box: Mailbox) {
  const trash = box.role === 'trash'
  const what = box.total === 1 ? '1 mensagem será apagada' : `${box.total} mensagens serão apagadas`
  const yes = await askConfirm({
    title: trash ? 'Esvaziar a Lixeira?' : 'Esvaziar o Spam?',
    message: `${what} para sempre. Não dá para desfazer.`,
    confirm: 'Esvaziar', danger: true,
  })
  if (yes) await emptyMailbox(box.id, trash ? 'Lixeira esvaziada' : 'Spam esvaziado')
}

const toInboxView = () => openView({ mailbox: mailboxes().find((b) => b.role === 'inbox')?.id ?? 'INBOX', title: ROLE_LABEL.inbox })

/** Whether a folder is the one given or is inside it, at any depth. */
function within(id: string, top: string) {
  for (let at = mailboxes().find((b) => b.id === id); at; at = mailboxes().find((b) => b.id === at!.parent)) {
    if (at.id === top) return true
    if (!at.parent) return false
  }
  return false
}

async function newSubfolder(box: Mailbox) {
  const name = await askText({ title: 'Nova subpasta', label: `Dentro de “${box.name}”`, confirm: 'Criar', validate: folderNameProblem })
  if (!name) return
  try {
    await batch([['Mailbox/create', { name, parent: box.id }, 'c']])
    toast('Pasta criada')
  } catch (e) {
    toast((e as Error).message, 'error')
  }
  loadMailboxes()
}

async function renameFolder(box: Mailbox) {
  const name = await askText({ title: 'Renomear pasta', label: 'Nome da pasta', value: box.name, confirm: 'Renomear', validate: folderNameProblem })
  if (!name || name === box.name) return
  const open = view()
  const affected = within(open.mailbox, box.id) // before the list changes
  try {
    const r = await batch([['Mailbox/rename', { mailbox: box.id, name }, 'n']])
    toast('Pasta renomeada')
    if (affected) {
      // The open folder has another id now: its own, or the one above it, changed.
      const id = (r.n as { id?: unknown } | null)?.id
      if (typeof id !== 'string' || !id) toInboxView()
      else openView(open.mailbox === box.id ? { mailbox: id, title: name } : { ...open, mailbox: id + open.mailbox.slice(box.id.length) })
    }
  } catch (e) {
    toast((e as Error).message, 'error')
  }
  loadMailboxes()
}

async function deleteFolder(box: Mailbox) {
  const lost = box.total === 0 ? 'A pasta está vazia e será apagada.'
    : `A pasta e ${box.total === 1 ? 'a mensagem' : `as ${box.total} mensagens`} dentro dela serão apagadas para sempre.`
  const yes = await askConfirm({ title: `Excluir a pasta “${box.name}”?`, message: `${lost} Não dá para desfazer.`, confirm: 'Excluir', danger: true })
  if (!yes) return
  forgetUndo() // what could be undone may have this folder as its way back
  try {
    await batch([['Mailbox/delete', { mailbox: box.id }, 'd']])
    toast('Pasta excluída')
    if (view().mailbox === box.id) toInboxView()
  } catch (e) {
    toast((e as Error).message, 'error')
  }
  loadMailboxes()
}

/**
 * What can be done with a folder as a whole. Only the Trash and the Spam folder can be emptied, and only
 * folders made by the user can be renamed, deleted or given folders inside. The server refuses the rest.
 */
export function folderMenu(box: Mailbox): MenuEntry[] {
  const entries: MenuEntry[] = [
    { id: 'read-all', label: 'Marcar todas como lidas', icon: 'mailOpen', disabled: !box.unread, run: () => markAllRead(box.id) },
  ]
  if (box.role === 'trash' || box.role === 'junk') {
    entries.push('separator', {
      id: 'empty', label: `Esvaziar ${ROLE_LABEL[box.role]}`, icon: 'trash', danger: true, disabled: !box.total, run: () => emptyFolder(box),
    })
  }
  if (!box.role) {
    const parent = mailboxes().some((b) => b.parent === box.id)
    entries.push(
      'separator',
      { id: 'subfolder', label: 'Nova subpasta…', icon: 'folder', run: () => newSubfolder(box) },
      { id: 'rename', label: 'Renomear…', icon: 'pencil', run: () => renameFolder(box) },
      'separator',
      {
        id: 'delete', label: 'Excluir pasta…', icon: 'trash', danger: true,
        disabled: parent, hint: parent ? 'Exclua as subpastas antes' : undefined, run: () => deleteFolder(box),
      },
    )
  }
  return entries
}
