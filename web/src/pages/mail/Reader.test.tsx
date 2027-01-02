import { fireEvent, render, screen } from '@solidjs/testing-library'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Body, Summary } from '../../lib/api'
import { me, setMe, setToasts, toasts } from '../../lib/state'
import { bodyOf, summary } from '../../test/data'
import { Dialogs } from '../../components/Dialog'
import { allBoxes } from '../../test/data'
import { fakeServer, settle } from '../../test/server'
import { composer, setComposer } from './Composer'
import Reader from './Reader'
import { body, frameDrawn, selected, setBody, setMailboxes, setMessages, setSelected, setView } from './store'

/** Opens a message in the reader as the store would after loading it. */
function show(m: Summary, b?: Body) {
  setMessages([m, summary(1)])
  setSelected(m)
  setBody(b ?? bodyOf(m))
  return render(() => <Reader />)
}
/** What the sandboxed frame is given to draw. */
const frameDoc = (c: HTMLElement) => c.querySelector('iframe')!.srcdoc
const frameBody = (c: HTMLElement) => frameDoc(c).split('<body>')[1]

beforeEach(() => {
  setView({ mailbox: 'INBOX', title: 'Entrada' })
  setMailboxes([])
  setMessages([])
  setSelected(null)
  setBody(null)
  setComposer(null)
  setToasts([])
  setMe({ email: 'marina@roosty.test', prefs: {} })
  window.innerWidth = 1280
})

describe('Reader', () => {
  it('asks for a message to be picked when none is open', () => {
    const { container } = render(() => <Reader />)
    expect(screen.getByText('Selecione uma mensagem')).toBeTruthy()
    expect(container.querySelector('iframe')).toBeNull()
  })

  it('shows subject, sender, recipients and a placeholder while the body loads', () => {
    setSelected(summary(7, { subject: '' }))
    const { container } = render(() => <Reader />)
    expect(screen.getByRole('heading').textContent).toBe('(sem assunto)')
    expect(container.querySelector('.sender b')!.textContent).toBe('Ana Ribeiro')
    expect(container.querySelector('.sender-address')!.textContent).toBe('<ana@roosty.test>')
    expect(container.querySelector('.sender-info')!.textContent).toContain('para Marina Gonçalves')
    expect(container.querySelector('.paper.loading')).not.toBeNull()
    expect(container.querySelector('iframe')).toBeNull()
  })

  it('lists who is in copy', () => {
    const m = summary(7)
    const { container } = show(m, bodyOf(m, {}, { cc: [{ email: 'financeiro@exemplo.test' }, { name: 'Suporte', email: 'suporte@exemplo.test' }] }))
    expect(container.querySelector('.sender-info')!.textContent).toContain('cc financeiro@exemplo.test, Suporte')
  })
})

describe('Reader: message content', () => {
  it('draws the message in a frame that cannot run scripts or load anything from outside', () => {
    const m = summary(7)
    const { container } = show(m, bodyOf(m, { hasHtml: true, html: '<p>Olá</p>' }))
    const frame = container.querySelector('iframe')!
    expect(frame.getAttribute('sandbox')).toBe('allow-same-origin allow-popups allow-popups-to-escape-sandbox')
    expect(frame.getAttribute('sandbox')).not.toContain('allow-scripts')
    expect(frameDoc(container)).toContain(`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'">`)
    expect(frameBody(container)).toContain('<p>Olá</p>')
  })

  it('cleans the HTML again in the browser, even though the server already did', () => {
    const m = summary(7)
    const hostile =
      '<p onclick="steal()">Oi</p><script>steal()</script><img src="x" onerror="steal()" srcset="https://rastreador.exemplo.test/p.gif 1x">' +
      '<a href="javascript:steal()">clique</a><form action="https://phishing.exemplo.test"><input name="senha"><button>Entrar</button></form>' +
      '<iframe src="https://phishing.exemplo.test"></iframe><svg><script>steal()</script></svg><style>body{background:url(https://rastreador.exemplo.test)}</style>'
    const { container } = show(m, bodyOf(m, { hasHtml: true, html: hostile }))
    const out = frameBody(container)
    for (const bad of ['steal', 'onclick', 'onerror', '<script', 'javascript:', '<form', '<input', '<button', '<iframe', '<svg', 'srcset', 'rastreador', 'phishing']) {
      expect(out, bad).not.toContain(bad)
    }
    expect(out).toContain('<p>Oi</p>')
    expect(out).toContain('clique')
  })

  it('shows plain text as text, with links that do not leak where the user came from', () => {
    const m = summary(7)
    const text = 'Veja <script>steal()</script> & "isto" em https://exemplo.test/a?b=1&c=2 agora'
    const { container } = show(m, bodyOf(m, {}, { text }))
    const out = frameBody(container)
    expect(out).not.toContain('<script')
    const doc = new DOMParser().parseFromString(frameDoc(container), 'text/html')
    expect(doc.querySelector('pre.plain')!.textContent).toBe(text)
    const link = doc.querySelector('pre.plain a') as HTMLAnchorElement
    expect([link.getAttribute('href'), link.rel]).toEqual(['https://exemplo.test/a?b=1&c=2', 'noopener noreferrer'])
    expect(doc.querySelector('base')!.getAttribute('target')).toBe('_blank')
  })

  it('warns when part of a message was left out', () => {
    const m = summary(7)
    show(m, bodyOf(m, {}, { truncated: true }))
    expect(screen.getByRole('status').textContent).toContain('Parte do conteúdo não foi carregada')
  })
})

describe('Reader: deceptive senders', () => {
  it('shows the real address and a warning when the name pretends to be another address', () => {
    const from = [{ name: 'seguranca@banco.exemplo.test', email: 'golpe@exemplo.test', warn: ['name-is-address'] }]
    const { container } = show(summary(7, { from }))
    expect(container.querySelector('.sender b')!.textContent).toBe('golpe@exemplo.test')
    expect(container.querySelector('.sender')!.textContent).not.toContain('banco.exemplo.test')
    expect(screen.getByRole('alert').textContent).toContain('Quem enviou foi golpe@exemplo.test')
    expect(container.querySelector('.quick-reply')!.textContent).toBe('Responder para golpe@exemplo.test…')
  })

  it('shows the punycode form of an international domain without a warning', () => {
    const from = [{ name: 'Loja', email: 'loja@açaí.exemplo.test', ascii: 'loja@xn--aa-4iaz.exemplo.test', warn: ['idn'] }]
    const { container } = show(summary(7, { from }))
    expect(container.querySelector('.sender-punycode')!.textContent).toBe(' (loja@xn--aa-4iaz.exemplo.test)')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('has no warning for an ordinary sender', () => {
    const { container } = show(summary(7))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(container.querySelector('.sender-punycode')).toBeNull()
  })
})

describe('Reader: remote images', () => {
  const blocked = (patch: Partial<Body>) => {
    const m = summary(7, { unread: false })
    return show(m, bodyOf(m, { hasHtml: true, html: '<p>Oferta</p>', ...patch }))
  }

  it('says how many images and trackers were held back', () => {
    const one = blocked({ blocked: 1, trackers: 1 })
    expect(one.container.querySelector('.privacy')!.textContent).toContain('1 imagem remota oculta e 1 rastreador bloqueado para proteger sua privacidade.')
    one.unmount()
    const many = blocked({ blocked: 4, trackers: 2 })
    expect(many.container.querySelector('.privacy')!.textContent).toContain('4 imagens remotas ocultas e 2 rastreadores bloqueados')
  })

  it('offers nothing to show when only trackers were blocked', () => {
    const { container } = blocked({ trackers: 3 })
    expect(container.querySelector('.privacy')!.textContent).toContain('3 rastreadores bloqueados')
    expect(screen.queryByText('Mostrar imagens')).toBeNull()
    expect(screen.queryByText('Sempre deste remetente')).toBeNull()
  })

  it('has no notice when nothing was blocked or the images are already allowed', () => {
    const none = blocked({})
    expect(none.container.querySelector('.privacy')).toBeNull()
    none.unmount()
    const allowed = blocked({ blocked: 2, remoteAllowed: true })
    expect(allowed.container.querySelector('.privacy')).toBeNull()
  })

  it('"Mostrar imagens" loads this message again with images, and nothing else', async () => {
    const srv = fakeServer({ 'Email/body': () => bodyOf(selected()!, { hasHtml: true, html: '<p>Oferta</p><img src="/img/s/e">', remoteAllowed: true }) })
    const { container } = blocked({ blocked: 2 })
    fireEvent.click(screen.getByText('Mostrar imagens'))
    await settle()
    expect(srv.calls).toEqual([{ method: 'Email/body', args: { mailbox: 'INBOX', id: 7, allowRemote: true } }])
    expect(container.querySelector('.privacy')).toBeNull()
    expect(frameBody(container)).toContain('<img src="/img/s/e">')
    expect(me()?.prefs.trustedSenders).toBeUndefined()
  })

  it('"Sempre deste remetente" records the trust on the server and in the preferences', async () => {
    const srv = fakeServer({
      'Sender/trust': () => ({ ok: true }),
      'Email/body': () => bodyOf(selected()!, { hasHtml: true, html: '<p>Oferta</p>', remoteAllowed: true }),
    })
    srv.route('PUT /api/prefs', () => ({ body: { ok: true } }))
    setMe({ email: 'marina@roosty.test', prefs: { trustedSenders: ['loja@exemplo.test'] } })
    const m = summary(7, { unread: false, from: [{ name: 'Ana Ribeiro', email: 'Ana@Roosty.Test' }] })
    show(m, bodyOf(m, { hasHtml: true, html: '<p>Oferta</p>', blocked: 2 }))
    fireEvent.click(screen.getByText('Sempre deste remetente'))
    await settle()
    expect(srv.calls).toEqual([
      { method: 'Sender/trust', args: { email: 'Ana@Roosty.Test' } },
      { method: 'Email/body', args: { mailbox: 'INBOX', id: 7, allowRemote: true } },
    ])
    expect(me()?.prefs.trustedSenders).toEqual(['loja@exemplo.test', 'ana@roosty.test'])
    expect(toasts().map((t) => t.text)).toEqual(['Imagens de Ana@Roosty.Test serão sempre exibidas'])
    // The list is saved a moment later. Waiting for it here keeps that request out of the tests that follow.
    await vi.waitFor(() => expect(srv.requests).toEqual([
      { route: 'PUT /api/prefs', body: { trustedSenders: ['loja@exemplo.test', 'ana@roosty.test'] } },
    ]), { timeout: 2000 })
  })

  it('trusts nobody when the server refuses', async () => {
    const srv = fakeServer({ 'Sender/trust': () => { throw new Error('endereço inválido') } })
    blocked({ blocked: 2 })
    fireEvent.click(screen.getByText('Sempre deste remetente'))
    await settle()
    expect(srv.argsOf('Email/body')).toEqual([])
    expect(me()?.prefs.trustedSenders).toBeUndefined()
    expect(toasts().map((t) => [t.text, t.kind])).toEqual([['endereço inválido', 'error']])
  })
})

describe('Reader: attachments', () => {
  const withFiles = () => {
    const m = summary(7, { hasAttachment: true })
    return show(m, bodyOf(m, {}, {
      attachments: [
        { index: 2, name: 'relatório 2026.pdf', type: 'application/pdf', size: 48 * 1024, inline: false },
        { index: 3, name: 'fatura.exe', type: 'application/x-msdownload', size: 2048, inline: false, dangerous: true },
      ],
    }))
  }

  it('links an ordinary file straight to its download', () => {
    const { container } = withFiles()
    const link = container.querySelector('a.att') as HTMLAnchorElement
    expect(link.getAttribute('href')).toBe('/api/attachment?m=INBOX&id=7&part=2')
    expect(link.getAttribute('download')).toBe('relatório 2026.pdf')
    expect(link.textContent).toBe('relatório 2026.pdf48 KB')
  })

  it('gives no link to a dangerous file before the warning is read', () => {
    const { container } = withFiles()
    expect(container.querySelectorAll('a[href*="part=3"]')).toHaveLength(0)
    const risky = container.querySelector('button.att.risky')!
    expect(risky.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(risky)
    expect(risky.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('alert').textContent).toContain('fatura.exe pode executar programas no seu computador')
    const anyway = screen.getByText('Baixar mesmo assim') as HTMLAnchorElement
    expect([anyway.getAttribute('href'), anyway.getAttribute('download')]).toEqual(['/api/attachment?m=INBOX&id=7&part=3', 'fatura.exe'])
  })

  it('takes the download link away again on cancel and when another message opens', () => {
    const { container } = withFiles()
    const risky = container.querySelector('button.att.risky')!
    fireEvent.click(risky)
    fireEvent.click(screen.getByText('Cancelar'))
    expect(container.querySelectorAll('a[href*="part=3"]')).toHaveLength(0)
    fireEvent.click(risky)
    expect(container.querySelectorAll('a[href*="part=3"]')).toHaveLength(1)
    setSelected(summary(1))
    expect(container.querySelectorAll('a[href*="part=3"]')).toHaveLength(0)
  })
})

describe('Reader: actions', () => {
  const open = () => {
    const srv = fakeServer({ 'Email/set': () => ({ ok: true }), 'Mailbox/get': () => ({ list: [] }), 'Email/body': (a) => bodyOf(summary(a.id)) })
    setMailboxes([{ id: 'INBOX', name: 'INBOX', role: 'inbox', total: 2, unread: 0 }])
    const view = show(summary(7, { unread: false }))
    return { srv, ...view }
  }

  it.each([
    ['Arquivar', { moveToRole: 'archive' }, 'Mensagem arquivada'],
    ['Marcar como spam', { moveToRole: 'junk' }, 'Movida para Spam'],
    ['Excluir', { destroy: true }, 'Movida para a Lixeira'],
  ])('%s sends the message away and says so', async (label, args, said) => {
    const { srv } = open()
    fireEvent.click(screen.getByLabelText(label))
    await settle()
    expect(srv.argsOf('Email/set')).toEqual([{ mailbox: 'INBOX', ids: [7], ...args }])
    expect(toasts().map((t) => t.text)).toEqual([said])
    expect(selected()?.id).toBe(1)
  })

  it('inside the Trash, Excluir asks before deleting for good', async () => {
    const srv = fakeServer({ 'Email/set': () => ({ ok: true }), 'Mailbox/get': () => ({ list: [] }) })
    setMailboxes(allBoxes())
    setView({ mailbox: 'Trash', title: 'Lixeira' })
    const m = summary(7, { mailbox: 'Trash', unread: false })
    setMessages([m])
    setSelected(m)
    setBody(bodyOf(m))
    render(() => (
      <>
        <Reader />
        <Dialogs />
      </>
    ))
    fireEvent.click(screen.getByLabelText('Excluir'))
    await settle()
    expect(srv.argsOf('Email/set')).toEqual([])
    expect(screen.getByRole('dialog').textContent).toContain('Excluir definitivamente?')
    fireEvent.click(screen.getByRole('dialog').querySelector('button[type=submit]')!)
    await settle()
    expect(srv.argsOf('Email/set')).toEqual([{ mailbox: 'Trash', ids: [7], destroy: true }])
    expect(toasts().map((t) => t.text)).toEqual(['Mensagem excluída para sempre'])
  })

  it('the star turns the favorite on and off', async () => {
    const { srv } = open()
    const star = screen.getByLabelText('Favorito')
    fireEvent.click(star)
    expect(star.classList.contains('on')).toBe(true)
    fireEvent.click(star)
    expect(star.classList.contains('on')).toBe(false)
    await settle()
    expect(srv.argsOf('Email/set').map((a) => a.flagged)).toEqual([true, false])
  })

  it('"Marcar como não lida" marks it, counts it and goes back to the list', async () => {
    const { srv } = open()
    fireEvent.click(screen.getByLabelText('Marcar como não lida'))
    await settle()
    expect(srv.argsOf('Email/set')).toEqual([{ mailbox: 'INBOX', ids: [7], seen: false }])
    expect([selected(), body()]).toEqual([null, null])
    expect(screen.getByText('Selecione uma mensagem')).toBeTruthy()
  })

  it('reply, reply to all and forward open the composer in that mode', () => {
    open()
    fireEvent.click(screen.getByText('Responder a todos'))
    expect(composer()).not.toBeNull()
    expect(composer()!.subject).toBe('Re: Assunto 7')
    setComposer(null)
    fireEvent.click(screen.getByText('Encaminhar', { selector: '.pill' }))
    expect(composer()!.subject).toBe('Fwd: Assunto 7')
    expect(composer()!.to).toBe('')
  })

  it('offers no quick reply inside the drafts folder', () => {
    setMailboxes(allBoxes())
    setView({ mailbox: 'Drafts', title: 'Rascunhos' })
    const { container } = show(summary(7, { mailbox: 'Drafts' }))
    expect(container.querySelector('.quick-reply')).toBeNull()
  })
})

describe('Reader: knowing when the message is on the screen', () => {
  it('says the body is drawn once the frame has loaded it, and not before', () => {
    const { container } = show(summary(7))
    expect(frameDrawn()).toBe(false)
    fireEvent.load(container.querySelector('iframe')!)
    expect(frameDrawn()).toBe(true)
  })

  it('is not drawn again until the frame loads the next body', () => {
    const { container } = show(summary(7))
    fireEvent.load(container.querySelector('iframe')!)
    setBody(bodyOf(summary(7), { html: '<p>outra versão</p>', hasHtml: true }))
    expect(frameDoc(container)).toContain('outra versão')
    expect(frameDrawn()).toBe(false)
    fireEvent.load(container.querySelector('iframe')!)
    expect(frameDrawn()).toBe(true)
  })
})

describe('Reader: a draft', () => {
  const draft = () => summary(12, { mailbox: 'Drafts', subject: 'Proposta', unread: false })

  it('offers to go on writing it, and nothing that answers it', () => {
    setMailboxes(allBoxes())
    setView({ mailbox: 'Drafts', title: 'Rascunhos' })
    const { container } = show(draft())
    expect([...container.querySelectorAll('.reader-actions button')].map((b) => b.textContent)).toEqual(['Continuar escrevendo'])
    expect([...container.querySelectorAll('.reader-bottom button')].map((b) => b.textContent)).toEqual(['Continuar escrevendo'])
    expect(container.querySelector('.quick-reply')).toBeNull()
    fireEvent.click(container.querySelector('.reader-actions button')!)
    expect([composer()?.subject, composer()?.replaceDraft]).toEqual(['Proposta', 12])
  })

  it('waits for the text of the draft before offering to continue it', () => {
    setMailboxes(allBoxes())
    const { container } = show(draft())
    const buttons = () => [...container.querySelectorAll<HTMLButtonElement>('.reader-actions button, .reader-bottom button')]
    setBody(null) // still on its way from the server
    expect(buttons().map((b) => b.disabled)).toEqual([true, true])
    fireEvent.click(buttons()[0])
    expect(composer()).toBeNull()
    setBody(bodyOf(draft()))
    expect(buttons().map((b) => b.disabled)).toEqual([false, false])
  })

  it('knows a draft by its folder, whatever the folder is called and whatever is on the screen', () => {
    setMailboxes([{ id: 'INBOX.Rascunhos', name: 'Rascunhos', role: 'drafts', total: 1, unread: 0 }])
    setView({ mailbox: 'INBOX', title: 'Favoritos', flagged: true })
    const { container } = show(summary(12, { mailbox: 'INBOX.Rascunhos' }))
    expect(container.querySelector('.reader-actions')!.textContent).toBe('Continuar escrevendo')
  })

  it('any other message is answered, not continued', () => {
    setMailboxes(allBoxes())
    const { container } = show(summary(7))
    expect([...container.querySelectorAll('.reader-actions button')].map((b) => b.textContent)).toEqual(['Responder', 'Responder a todos', 'Encaminhar'])
    expect(container.querySelector('.quick-reply')).not.toBeNull()
    expect(screen.queryByText('Continuar escrevendo')).toBeNull()
  })
})
