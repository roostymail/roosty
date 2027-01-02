import { askConfirm } from '../../components/Dialog'
import type { MenuEntry, MenuItem } from '../../components/Menu'
import type { Summary } from '../../lib/api'
import { openComposer } from './Composer'
import { body, mailboxes, moveTo, openMessage, selected, setFlag } from './store'

// What can be done with a message, and the menu that offers it. The rules
// by folder are in section 6 of the backlog: each folder shows only what
// makes sense there.

const roleOf = (m: Summary) => mailboxes().find((b) => b.id === m.mailbox)?.role

/** Deletes a message: to the Trash, or for good when it is already there, after asking. */
export async function deleteMessage(m: Summary) {
  if (roleOf(m) !== 'trash') return moveTo(m, 'destroy', 'Movida para a Lixeira')
  const yes = await askConfirm({
    title: 'Excluir definitivamente?',
    message: `“${m.subject || '(sem assunto)'}” será apagada para sempre. Não dá para desfazer.`,
    confirm: 'Excluir', danger: true,
  })
  if (yes) await moveTo(m, 'destroy', 'Mensagem excluída para sempre')
}

/** Opens the message if it is not the one on screen, then the composer about it. */
async function compose(m: Summary, mode: 'reply' | 'replyAll' | 'forward') {
  const open = () => selected()?.id === m.id && selected()?.mailbox === m.mailbox && !!body()
  if (!open()) await openMessage(m)
  if (open()) openComposer(mode) // not when it failed to open: there would be nothing to quote
}

/** The context menu of one message. */
export function messageMenu(m: Summary): MenuEntry[] {
  const role = roleOf(m)
  const groups: MenuItem[][] = [
    [{ id: 'open', label: 'Abrir', icon: 'mailOpen', shortcut: 'Enter', run: () => openMessage(m) }],
    role === 'drafts' ? [] : [
      { id: 'reply', label: 'Responder', icon: 'reply', shortcut: 'r', run: () => compose(m, 'reply') },
      { id: 'reply-all', label: 'Responder a todos', icon: 'replyAll', shortcut: 'a', run: () => compose(m, 'replyAll') },
      { id: 'forward', label: 'Encaminhar', icon: 'forward', shortcut: 'f', run: () => compose(m, 'forward') },
    ],
    [
      m.unread
        ? { id: 'read', label: 'Marcar como lida', icon: 'mailOpen', run: () => setFlag(m, 'seen', true) }
        : { id: 'unread', label: 'Marcar como não lida', icon: 'mail', run: () => setFlag(m, 'seen', false) },
      m.flagged
        ? { id: 'unflag', label: 'Remover dos favoritos', icon: 'star', shortcut: 's', run: () => setFlag(m, 'flagged', false) }
        : { id: 'flag', label: 'Adicionar aos favoritos', icon: 'star', shortcut: 's', run: () => setFlag(m, 'flagged', true) },
    ],
    [],
  ]
  const organize = groups[3]
  const toInbox = () => moveTo(m, 'inbox', 'Movida para a Entrada')
  if (role === 'trash') {
    organize.push({ id: 'restore', label: 'Restaurar', icon: 'inbox', run: toInbox })
    organize.push({ id: 'destroy', label: 'Excluir definitivamente', icon: 'trash', danger: true, run: () => deleteMessage(m) })
  } else {
    if (role !== 'archive' && role !== 'drafts' && role !== 'junk') {
      organize.push({ id: 'archive', label: 'Arquivar', icon: 'archive', shortcut: 'e', run: () => moveTo(m, 'archive', 'Mensagem arquivada') })
    }
    if (role === 'junk') organize.push({ id: 'not-junk', label: 'Não é spam', icon: 'inbox', run: toInbox })
    else if (role !== 'sent' && role !== 'drafts') {
      organize.push({ id: 'junk', label: 'Marcar como spam', icon: 'alert', shortcut: '!', run: () => moveTo(m, 'junk', 'Movida para Spam') })
    }
    organize.push({ id: 'delete', label: 'Excluir', icon: 'trash', shortcut: '#', run: () => deleteMessage(m) })
  }
  return groups.filter((g) => g.length).flatMap((g, i) => (i ? ['separator' as const, ...g] : g))
}
