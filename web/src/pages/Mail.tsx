import { createEffect, createMemo, createResource, createSignal, For, Index, onCleanup, onMount, Show } from 'solid-js'
import { senderLabel } from '../lib/sender'
import { api, batch, setUnauthorizedHandler, Summary, type Mailbox } from '../lib/api'
import { navigate } from '../lib/router'
import { applyUserTheme, initials, me, setMe, shortDate, toast, updatePrefs, brand } from '../lib/state'
import { THEMES } from '../lib/theme'
import Icon from '../components/Icon'
import { askText, dialogOpen } from '../components/Dialog'
import { openMenu } from '../components/Menu'
import { archive, batchBar, deleteMessages, folderMenu, folderNameProblem, markJunk, menuTitle, messageMenu, moveToFolder } from './mail/actions'
import { Brand } from '../components/Logo'
import Reader from './mail/Reader'
import Composer, { composer, openComposer } from './mail/Composer'
import Settings from './mail/Settings'
import {
  canUndo, clearPicked, closeMessage, drawer, loadMailboxes, loadMessages, loading, mailboxes, messages, openMessage, openView, pickAll, picked,
  pickedMessages, pickOnly, pickRange, ROLE_ICON, ROLE_LABEL, roleBox, screen, selected, setDrawer, setFlag, setFlagMany, setScreen, togglePick, total, undoLast, view,
} from './mail/store'

function TopBar() {
  const [menu, setMenu] = createSignal<'' | 'account' | 'quick'>('')
  const [q, setQ] = createSignal('')
  const search = (e: Event) => {
    e.preventDefault()
    const text = q().trim()
    const v = view()
    openView({ mailbox: v.mailbox, title: text ? `Busca: ${text}` : v.title.replace(/^Busca: .*/, 'Entrada'), text: text || undefined })
  }
  const logout = async () => {
    await api.post('/api/auth/logout').catch(() => {})
    location.href = '/login'
  }
  const close = (e: MouseEvent) => {
    if (!(e.target as HTMLElement).closest('.menu-wrap')) setMenu('')
  }
  onMount(() => document.addEventListener('click', close))
  onCleanup(() => document.removeEventListener('click', close))
  return (
    <header class="topbar">
      <button class="icon-btn mobile-only" aria-label="Menu" onClick={() => setDrawer(true)}><Icon name="menu" size={22} /></button>
      <div class="topbar-brand desktop-only"><Brand /></div>
      <form class="search" onSubmit={search} role="search">
        <Icon name="search" />
        <input id="search" type="search" placeholder="Buscar emails" value={q()} onInput={(e) => setQ(e.currentTarget.value)} aria-label="Buscar emails" />
      </form>
      <span class="grow desktop-only" />
      <div class="menu-wrap desktop-only">
        <button class="icon-btn" aria-label="Ajustes rápidos" onClick={() => setMenu(menu() === 'quick' ? '' : 'quick')}><Icon name="sliders" /></button>
        <Show when={menu() === 'quick'}>
          <div class="menu quick">
            <div class="menu-label">Tema</div>
            <div class="mini-themes">
              <For each={THEMES.filter((t) => !brand()?.themes?.length || brand()!.themes.includes(t.id))}>
                {(t) => (
                  <button class="mini-theme" classList={{ on: (me()?.prefs.theme || brand()?.defaultTheme || 'claro') === t.id }} title={t.name}
                    style={{ background: t.list, 'border-color': t.border }} onClick={() => updatePrefs({ theme: t.id })}>
                    <span style={{ background: t.accent }} />
                  </button>
                )}
              </For>
            </div>
            <div class="menu-label">Densidade</div>
            <div class="seg">
              <button classList={{ on: me()?.prefs.density !== 'compact' }} onClick={() => updatePrefs({ density: 'comfortable' })}>Confortável</button>
              <button classList={{ on: me()?.prefs.density === 'compact' }} onClick={() => updatePrefs({ density: 'compact' })}>Compacta</button>
            </div>
            <button class="menu-item" onClick={() => { setMenu(''); setScreen('settings') }}><Icon name="settings" size={16} />Todas as configurações</button>
          </div>
        </Show>
      </div>
      <div class="menu-wrap">
        <button class="account" aria-label="Conta" onClick={() => setMenu(menu() === 'account' ? '' : 'account')}>
          <span class="avatar accent sm">{initials(me()?.prefs.displayName || me()?.email || '?')}</span>
          <span class="desktop-only">{me()?.email}</span>
          <Icon name="chevronDown" size={15} class="desktop-only" />
        </button>
        <Show when={menu() === 'account'}>
          <div class="menu right">
            <div class="menu-user"><b>{me()?.prefs.displayName || 'Sua conta'}</b><span class="muted small">{me()?.email}</span></div>
            <button class="menu-item" onClick={() => { setMenu(''); setScreen('settings') }}><Icon name="settings" size={16} />Configurações</button>
            <button class="menu-item" onClick={logout}><Icon name="logout" size={16} />Sair</button>
          </div>
        </Show>
      </div>
    </header>
  )
}

const isActive = (id: string, flagged = false) => screen() === 'mail' && view().mailbox === id && !!view().flagged === flagged && !view().text

/**
 * One folder of the sidebar (and "Favoritos" under the inbox). Drawn by folder
 * id, like the messages: when the server sends the folders again, with new
 * counts, each one stays the same button, with its focus.
 */
function Folder(props: { id: string }) {
  // A folder may be asked about once more while it is leaving the list: it answers with what it last had.
  const find = () => mailboxes().find((b) => b.id === props.id)
  const m = createMemo<Mailbox>((last) => find() ?? last, find()!)
  const name = () => (m().role && ROLE_LABEL[m().role!]) || m().name
  const count = () => (m().role === 'drafts' ? m().total : m().unread)
  const menu = (at: { x: number; y: number } | HTMLElement) => openMenu({ at, label: 'Ações da pasta', title: name(), entries: folderMenu(m()) })
  return (
    <>
      <button class="nav-item" classList={{ active: isActive(props.id), sub: !m().role && !!m().parent }} onClick={() => openView({ mailbox: props.id, title: name() })}
        onContextMenu={(e) => { e.preventDefault(); menu({ x: e.clientX, y: e.clientY }) }}
        onKeyDown={(e) => {
          if (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey)) return
          e.preventDefault()
          menu(e.currentTarget)
        }}>
        <Icon name={(m().role && ROLE_ICON[m().role!]) || 'folder'} /><span class="grow">{name()}</span>
        <Show when={count()}><span class="count">{count()}</span></Show>
      </button>
      <Show when={m().role === 'inbox'}>
        <button class="nav-item" classList={{ active: isActive(props.id, true) }} onClick={() => openView({ mailbox: props.id, flagged: true, title: 'Favoritos' })}>
          <Icon name="star" /><span class="grow">Favoritos</span>
        </button>
      </Show>
    </>
  )
}

function Sidebar() {
  const sys = () => mailboxes().filter((m) => m.role)
  const custom = () => mailboxes().filter((m) => !m.role)
  const [foldersOpen, setFoldersOpen] = createSignal(true)
  const newFolder = async () => {
    const name = await askText({ title: 'Nova pasta', label: 'Nome da pasta', confirm: 'Criar', validate: folderNameProblem })
    if (!name) return
    try {
      await batch([['Mailbox/create', { name }, 'c']])
      loadMailboxes()
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }
  return (
    <>
      <div class="scrim mobile-only" classList={{ show: drawer() }} onClick={() => setDrawer(false)} />
      <nav class="sidebar" classList={{ open: drawer() }} aria-label="Pastas">
        <div class="mobile-only drawer-brand"><Brand /></div>
        <button class="compose-btn" onClick={() => { setDrawer(false); openComposer('new') }}><Icon name="pencil" />Escrever</button>
        <div class="nav">
          <For each={sys().map((m) => m.id)}>{(id) => <Folder id={id} />}</For>
        </div>
        <div class="divider" />
        <div class="nav-section">
          <button class="nav-head" onClick={() => setFoldersOpen(!foldersOpen())}>
            <Icon name={foldersOpen() ? 'chevronDown' : 'chevronRight'} size={14} />PASTAS
          </button>
          <button class="icon-btn sm" aria-label="Nova pasta" title="Nova pasta" onClick={newFolder}>+</button>
        </div>
        <Show when={foldersOpen()}>
          <div class="nav">
            <For each={custom().map((m) => m.id)} fallback={<p class="muted small nav-empty">Nenhuma pasta criada</p>}>{(id) => <Folder id={id} />}</For>
          </div>
        </Show>
        <span class="grow" />
        <button class="nav-item mobile-only" onClick={() => { setDrawer(false); setScreen('settings') }}><Icon name="settings" /><span class="grow">Configurações</span></button>
        <p class="muted small hint desktop-only">Pressione <kbd>?</kbd> para ver os atalhos</p>
      </nav>
    </>
  )
}

// The list is drawn by message id, not by message object: a message that
// changes (read, favorite) stays the same line on screen, and keeps the
// keyboard focus and the pointer where they were.
function Row(props: { id: number; byId: () => Map<number, Summary> }) {
  // A line may be asked about once more while it is leaving the list: it answers with what it last had.
  const m = createMemo<Summary>((last) => props.byId().get(props.id) ?? last, props.byId().get(props.id)!)
  const who = () => {
    const sentBox = roleBox('sent')?.id === m().mailbox || roleBox('drafts')?.id === m().mailbox
    const a = sentBox ? m().to[0] : m().from[0]
    return (sentBox ? 'Para: ' : '') + senderLabel(a)
  }
  const isPicked = () => picked().has(props.id)
  // The menu is about the whole selection when this message is part of it. Asked
  // for outside the selection, the selection moves here; with none, none starts.
  const menu = (at: { x: number; y: number } | HTMLElement) => {
    if (picked().size && !isPicked()) pickOnly(props.id)
    const about = isPicked() ? pickedMessages() : [m()]
    openMenu({ at, label: 'Ações da mensagem', title: menuTitle(about), entries: messageMenu(about) })
  }
  const pick = (e: MouseEvent) => (e.shiftKey ? pickRange(props.id) : togglePick(props.id))
  const onClick = (e: MouseEvent) => {
    if (e.shiftKey || e.ctrlKey || e.metaKey) return pick(e)
    clearPicked()
    openMessage(m())
  }
  const onKey = (e: KeyboardEvent & { currentTarget: HTMLElement }) => {
    if (e.target !== e.currentTarget) return // a key on a button inside the row belongs to the button
    if (e.key === 'Enter') openMessage(m())
    else if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
      e.preventDefault()
      menu(e.currentTarget)
    }
  }
  return (
    <div class="row" classList={{ unread: m().unread, selected: selected()?.id === m().id, picked: isPicked() }} role="option"
      aria-selected={picked().size ? isPicked() : selected()?.id === m().id} data-id={props.id}
      tabIndex={0} onClick={onClick} onKeyDown={onKey} onMouseDown={(e) => e.shiftKey && e.preventDefault() /* a range of messages, not of text */}
      onContextMenu={(e) => { e.preventDefault(); menu({ x: e.clientX, y: e.clientY }) }}>
      <span class="pick-slot">
        <span class="avatar">{initials(senderLabel(m().from[0]))}</span>
        <input type="checkbox" class="pick" aria-label={`Selecionar: ${m().subject || '(sem assunto)'}`} checked={isPicked()}
          onClick={(e) => { e.stopPropagation(); pick(e) }} onKeyDown={(e) => e.stopPropagation()} />
      </span>
      <div class="row-body">
        <div class="row-line">
          <Show when={m().unread}><span class="dot" /></Show>
          <span class="row-from">{who()}</span>
          <span class="row-date">{shortDate(m().date)}</span>
        </div>
        <div class="row-line">
          <span class="row-subject">{m().subject || '(sem assunto)'}</span>
          <Show when={m().hasAttachment}><Icon name="paperclip" size={14} class="muted" /></Show>
          <button class="icon-btn xs star" classList={{ on: m().flagged }} aria-label="Favorito" onClick={(e) => { e.stopPropagation(); setFlag(m(), 'flagged', !m().flagged) }}><Icon name="star" size={14} /></button>
          <button class="icon-btn xs more desktop-only" aria-label="Mais ações" aria-haspopup="menu" onClick={(e) => { e.stopPropagation(); menu(e.currentTarget) }}><Icon name="more" size={14} /></button>
        </div>
        <div class="row-preview">{m().preview}</div>
      </div>
    </div>
  )
}

/** The checkbox that takes every message on screen, or lets go of all. */
function PickAll() {
  const all = () => messages().length > 0 && picked().size === messages().length
  return (
    <input type="checkbox" class="pick all" aria-label="Selecionar todas" title="Selecionar todas" checked={all()}
      ref={(el) => createEffect(() => { el.indeterminate = picked().size > 0 && !all() })} onClick={() => (all() ? clearPicked() : pickAll())} />
  )
}

function MessageList() {
  const byId = createMemo(() => new Map(messages().map((m) => [m.id, m])))
  return (
    <section class="list" aria-label="Mensagens">
      <div class="list-head" classList={{ picking: picked().size > 0 }} role={picked().size ? 'toolbar' : undefined}
        aria-label={picked().size ? 'Ações para as mensagens selecionadas' : undefined}>
        <Show when={messages().length}><PickAll /></Show>
        <Show when={picked().size} fallback={
          <>
            <div class="grow">
              <h2>{view().title}</h2>
              <span class="muted small">{total() ? `${messages().length} de ${total()}` : loading() ? 'Carregando…' : 'Nenhuma mensagem'}</span>
            </div>
            <div class="seg sm">
              <button classList={{ on: !view().unread }} onClick={() => openView({ ...view(), unread: undefined })}>Todas</button>
              <button classList={{ on: !!view().unread }} onClick={() => openView({ ...view(), unread: true })}>Não lidas</button>
            </div>
            <button class="icon-btn" aria-label="Atualizar" title="Atualizar" onClick={() => { loadMessages(); loadMailboxes() }}><Icon name="refresh" size={17} /></button>
            {/* for the folder as a whole: not on a search or on the favorites, which show only part of it */}
            <Show when={!view().text && !view().flagged && mailboxes().find((b) => b.id === view().mailbox)}>
              {(box) => (
                <button class="icon-btn" aria-label="Ações da pasta" title="Ações da pasta" aria-haspopup="menu"
                  onClick={(e) => openMenu({ at: e.currentTarget, label: 'Ações da pasta', title: view().title, entries: folderMenu(box()) })}>
                  <Icon name="more" size={17} />
                </button>
              )}
            </Show>
          </>
        }>
          <span class="grow pick-count" aria-live="polite">{picked().size === 1 ? '1 selecionada' : `${picked().size} selecionadas`}</span>
          {/* by position, not by action: "add to favorites" turns into "remove" in place and keeps the focus */}
          <Index each={batchBar(pickedMessages())}>
            {(it) => <button class="icon-btn" classList={{ danger: !!it().danger }} aria-label={it().label} title={it().label} onClick={() => it().run?.()}><Icon name={it().icon!} size={17} /></button>}
          </Index>
          <button class="icon-btn" aria-label="Limpar seleção" title="Limpar seleção (Esc)" onClick={clearPicked}><Icon name="x" size={17} /></button>
        </Show>
      </div>
      <div class="rows" role="listbox" aria-multiselectable="true" aria-label={view().title}>
        <Show when={messages().length || loading()} fallback={
          <div class="empty"><Icon name="inbox" size={40} /><p class="empty-title">Nada por aqui</p><p class="muted">{view().text ? 'Nenhum email corresponde à busca.' : 'As mensagens que chegarem aparecem aqui na hora.'}</p></div>
        }>
          <For each={messages().map((m) => m.id)}>{(id) => <Row id={id} byId={byId} />}</For>
          <Show when={loading() && !messages().length}>
            <For each={[1, 2, 3, 4, 5]}>{() => <div class="row skeleton-row"><span class="avatar" /><div class="row-body"><div class="skeleton" /><div class="skeleton short" /></div></div>}</For>
          </Show>
          <Show when={messages().length < total()}>
            <button class="load-more" disabled={loading()} onClick={() => loadMessages(true)}>{loading() ? 'Carregando…' : 'Carregar mais'}</button>
          </Show>
        </Show>
      </div>
      <button class="fab mobile-only" onClick={() => openComposer('new')}><Icon name="pencil" size={20} />Escrever</button>
    </section>
  )
}

const SHORTCUTS: [string, string][] = [
  ['j / k', 'Próxima / anterior'], ['Enter', 'Abrir'], ['u', 'Voltar para a lista'], ['c', 'Escrever'], ['r', 'Responder'],
  ['a', 'Responder a todos'], ['f', 'Encaminhar'], ['e', 'Arquivar'], ['#', 'Excluir'], ['!', 'Spam'], ['s', 'Favorito'], ['v', 'Mover para'], ['x', 'Selecionar'], ['Ctrl+A', 'Selecionar todas'], ['Ctrl+Z', 'Desfazer'], ['Shift+I', 'Marcar como lida'], ['Shift+U', 'Marcar como não lida'], ['Shift+F10', 'Ações da mensagem'], ['/', 'Buscar'], ['?', 'Atalhos'],
]

export default function MailApp() {
  const [help, setHelp] = createSignal(false)
  const [loaded] = createResource(async () => {
    setUnauthorizedHandler(() => navigate('/login', true))
    try {
      const r = await api.get<{ email: string; prefs: any }>('/api/me')
      setMe(r)
      applyUserTheme()
      await loadMailboxes()
      loadMessages()
      return true
    } catch {
      navigate('/login', true)
      return false
    }
  })

  // Real-time updates over Server-Sent Events.
  let es: EventSource | undefined
  onMount(() => {
    es = new EventSource('/api/events')
    es.addEventListener('mailbox', () => {
      loadMailboxes()
      if (view().mailbox === 'INBOX' && screen() === 'mail') loadMessages()
    })
  })
  onCleanup(() => es?.close())

  const move = (d: number) => {
    const list = messages()
    const i = list.findIndex((m) => m.id === selected()?.id)
    const next = list[Math.min(list.length - 1, Math.max(0, i + d))]
    if (next) openMessage(next)
  }
  const onKey = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement
    if (dialogOpen()) return // a question is on screen: keys belong to it
    if (t.closest('input:not([type=checkbox]), textarea, [contenteditable], .composer') || e.altKey) return
    if (e.metaKey || e.ctrlKey) {
      if (e.key.toLowerCase() === 'a' && screen() === 'mail' && messages().length) {
        e.preventDefault() // all the messages, not all the text of the page
        pickAll()
      } else if (e.key.toLowerCase() === 'z' && !e.shiftKey && canUndo()) {
        e.preventDefault()
        undoLast()
      }
      return
    }
    const m = selected()
    // Actions go to the picked messages when there are any; otherwise to the open one.
    const some = picked().size ? pickedMessages() : m ? [m] : []
    const focused = Number((t.closest('.row') as HTMLElement | null)?.dataset.id) || m?.id
    const actions: Record<string, () => void> = {
      j: () => move(1), k: () => move(-1), u: closeMessage, c: () => openComposer('new'), '/': () => document.getElementById('search')?.focus(),
      '?': () => setHelp(!help()), Escape: () => { setHelp(false); clearPicked() },
      x: () => focused && togglePick(focused),
      I: () => setFlagMany(some, 'seen', true), U: () => setFlagMany(some, 'seen', false),
      r: () => m && openComposer('reply'), a: () => m && openComposer('replyAll'), f: () => m && openComposer('forward'),
      e: () => archive(some), '#': () => deleteMessages(some), v: () => moveToFolder(some),
      '!': () => markJunk(some), s: () => setFlagMany(some, 'flagged', !some.every((x) => x.flagged)),
    }
    const fn = actions[e.key]
    if (fn) {
      e.preventDefault()
      fn()
    }
  }
  onMount(() => document.addEventListener('keydown', onKey))
  onCleanup(() => document.removeEventListener('keydown', onKey))

  return (
    <Show when={loaded()} fallback={<div class="boot" />}>
      <div class="app" classList={{ reading: !!selected() && screen() === 'mail' }}>
        <TopBar />
        <div class="body">
          <Sidebar />
          <Show when={screen() === 'mail'} fallback={<Settings />}>
            <MessageList />
            <Reader />
          </Show>
        </div>
        <Show when={composer()} keyed>{(_draft) => <Composer />}</Show>
        <Show when={help()}>
          <div class="modal-scrim" onClick={() => setHelp(false)}>
            <div class="modal" role="dialog" aria-label="Atalhos de teclado" onClick={(e) => e.stopPropagation()}>
              <div class="modal-head"><h2>Atalhos de teclado</h2><button class="icon-btn" aria-label="Fechar" onClick={() => setHelp(false)}><Icon name="x" /></button></div>
              <div class="shortcuts">
                <For each={SHORTCUTS}>{([k, d]) => <div class="shortcut"><kbd>{k}</kbd><span>{d}</span></div>}</For>
              </div>
            </div>
          </div>
        </Show>
      </div>
    </Show>
  )
}
