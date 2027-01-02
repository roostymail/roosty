import { fireEvent, render, screen } from '@solidjs/testing-library'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Dialogs } from '../../components/Dialog'
import { setMe, setToasts, toasts } from '../../lib/state'
import { ANA, bodyOf, boxes, MARINA, summary } from '../../test/data'
import { fakeServer, settle, type FakeServer } from '../../test/server'
import Composer, { composer, openComposer, setComposer } from './Composer'
import { setBody, setMailboxes, setSelected, setView } from './store'

const said = () => toasts().map((t) => [t.text, t.kind])
const type = (c: HTMLElement, id: string, value: string) => fireEvent.input(c.querySelector(id)!, { target: { value } })
const editor = (c: HTMLElement) => c.querySelector('.composer-editor') as HTMLElement
/** Puts a paragraph in the message body, as typing would. */
function writeBody(c: HTMLElement, text: string) {
  const p = document.createElement('p')
  p.textContent = text
  editor(c).replaceChildren(p)
}

function mailServer(): FakeServer {
  const srv = fakeServer({
    'Email/send': () => ({ sent: true }),
    'Email/saveDraft': () => ({ ok: true }),
    'Mailbox/get': () => ({ list: boxes() }),
    'Email/query': () => ({ ids: [], total: 0, position: 0 }),
    'Email/get': () => ({ list: [] }),
  })
  let n = 0
  srv.route('POST /api/upload', () => ({ body: { id: `up${++n}`, name: 'relatorio.pdf', type: 'application/pdf', size: 2048 } }))
  return srv
}

/** Opens a received message, as if the user were reading it. */
function reading(message: Parameters<typeof bodyOf>[2] = {}, patch: Parameters<typeof bodyOf>[1] = {}) {
  const m = summary(7, { subject: 'Orçamento' })
  setSelected(m)
  setBody(bodyOf(m, patch, { subject: 'Orçamento', ...message }))
}

function write() {
  openComposer('new')
  return render(() => <Composer />)
}

beforeEach(() => {
  setComposer(null)
  setSelected(null)
  setBody(null)
  setMailboxes([])
  setView({ mailbox: 'INBOX', title: 'Entrada' })
  setToasts([])
  setMe({ email: MARINA.email, prefs: {} })
})

describe('openComposer', () => {
  it('starts an empty message with the signature, as text', () => {
    setMe({ email: MARINA.email, prefs: { signature: 'Marina <b>Gonçalves</b>\nroosty.test' } })
    openComposer()
    const d = composer()!
    expect([d.to, d.cc, d.bcc, d.subject, d.showCc]).toEqual(['', '', '', '', false])
    expect(d.html).toContain('<div class="signature">-- <br>Marina &lt;b&gt;Gonçalves&lt;/b&gt;<br>roosty.test</div>')
  })

  it('keeps the message being written when asked for a new one', () => {
    openComposer()
    const first = composer()
    openComposer()
    expect(composer()).toBe(first)
  })

  it('a reply goes to the sender, in the same thread, quoting the text as text', () => {
    reading({ text: 'Segue <script>steal()</script>\nAbraço', references: '<a@roosty.test>' })
    openComposer('reply')
    const d = composer()!
    expect([d.to, d.cc, d.subject]).toEqual(['Ana Ribeiro <ana@roosty.test>', '', 'Re: Orçamento'])
    expect([d.inReplyTo, d.references]).toEqual(['<7@roosty.test>', '<a@roosty.test>'])
    expect(d.html).toContain('Ana Ribeiro &lt;ana@roosty.test&gt; escreveu:')
    expect(d.html).toContain('<blockquote>Segue &lt;script&gt;steal()&lt;/script&gt;<br>Abraço</blockquote>')
  })

  it('a reply honors Reply-To and does not pile up "Re:"', () => {
    reading({ subject: 'RE: Orçamento', replyTo: [{ email: 'vendas@exemplo.test' }] })
    openComposer('reply')
    expect([composer()!.to, composer()!.subject]).toEqual(['vendas@exemplo.test', 'RE: Orçamento'])
  })

  it('reply to all copies the others, but not the user nor who already gets the reply', () => {
    reading({
      to: [{ name: 'Marina Gonçalves', email: 'Marina@Roosty.Test' }, { email: 'financeiro@exemplo.test' }, ANA],
      cc: [{ name: 'Suporte', email: 'suporte@exemplo.test' }],
    })
    openComposer('replyAll')
    const d = composer()!
    expect(d.to).toBe('Ana Ribeiro <ana@roosty.test>')
    expect(d.cc).toBe('financeiro@exemplo.test, Suporte <suporte@exemplo.test>')
    expect(d.showCc).toBe(true)
  })

  it('reply to all with nobody else shows no copy field', () => {
    reading()
    openComposer('replyAll')
    expect([composer()!.cc, composer()!.showCc]).toEqual(['', false])
  })

  it('a forward has no recipient, no thread, and quotes without scripts or images', () => {
    reading(
      { from: [{ name: '<i>Ana</i>', email: 'ana@roosty.test' }] },
      { hasHtml: true, html: '<p>Veja</p><img src="/img/s/e"><script>steal()</script><style>p{color:red}</style>' },
    )
    openComposer('forward')
    const d = composer()!
    expect([d.to, d.subject, d.inReplyTo]).toEqual(['', 'Fwd: Orçamento', undefined])
    expect(d.html).toContain('De: &lt;i&gt;Ana&lt;/i&gt; &lt;ana@roosty.test&gt;')
    expect(d.html).toContain('Assunto: Orçamento<br>Para: Marina Gonçalves &lt;marina@roosty.test&gt;')
    expect(d.html).toContain('<p>Veja</p>')
    for (const bad of ['<img', '<script', 'steal', '<style']) expect(d.html, bad).not.toContain(bad)
  })
})

describe('Composer: sending', () => {
  it('refuses to send to nobody', async () => {
    const srv = mailServer()
    const { container } = write()
    type(container, '#compose-subject', 'Oi')
    fireEvent.click(screen.getByText('Enviar'))
    await settle()
    expect(said()).toEqual([['Adicione pelo menos um destinatário', 'error']])
    expect(srv.calls).toEqual([])
    expect(composer()).not.toBeNull()
  })

  it('sends what was written, closes, and refreshes the folders', async () => {
    const srv = mailServer()
    setMe({ email: MARINA.email, prefs: { displayName: 'Marina Gonçalves' } })
    const { container } = write()
    expect(container.querySelector('.cf-static')!.textContent).toBe('Marina Gonçalves <marina@roosty.test>')
    type(container, '#compose-to', '"Ribeiro, Ana" <ana@roosty.test>; financeiro@exemplo.test ,  ')
    fireEvent.click(screen.getByText('Cc/Cco'))
    type(container, '#compose-cc', 'suporte@exemplo.test')
    type(container, '#compose-bcc', 'arquivo@exemplo.test')
    type(container, '#compose-subject', 'Reunião')
    writeBody(container, 'Até amanhã')
    fireEvent.click(screen.getByText('Enviar'))
    await settle()
    expect(srv.argsOf('Email/send')).toEqual([{
      fromName: 'Marina Gonçalves', to: ['"Ribeiro, Ana" <ana@roosty.test>', 'financeiro@exemplo.test'], cc: ['suporte@exemplo.test'],
      bcc: ['arquivo@exemplo.test'], subject: 'Reunião', html: '<p>Até amanhã</p>', inReplyTo: '', references: '', attachments: [],
    }])
    expect(composer()).toBeNull()
    expect(said()).toEqual([['Mensagem enviada', 'info']])
    expect(srv.argsOf('Mailbox/get')).toHaveLength(1)
    expect(srv.argsOf('Email/query')).toHaveLength(0)
  })

  it('a reply carries the thread of the message it answers', async () => {
    const srv = mailServer()
    reading({ references: '<a@roosty.test>' })
    openComposer('reply')
    render(() => <Composer />)
    fireEvent.click(screen.getByText('Enviar'))
    await settle()
    expect(srv.argsOf('Email/send')[0]).toMatchObject({ to: ['Ana Ribeiro <ana@roosty.test>'], subject: 'Re: Orçamento', inReplyTo: '<7@roosty.test>', references: '<a@roosty.test>' })
  })

  it('refreshes the list when the user is looking at the sent folder', async () => {
    const srv = mailServer()
    setMailboxes([...boxes(), { id: 'Sent', name: 'Sent', role: 'sent', total: 0, unread: 0 }])
    setView({ mailbox: 'Sent', title: 'Enviados' })
    const { container } = write()
    type(container, '#compose-to', ANA.email)
    fireEvent.click(screen.getByText('Enviar'))
    await settle()
    expect(srv.argsOf('Email/query').map((a) => a.mailbox)).toEqual(['Sent'])
  })

  it('keeps the message open with its text when the server refuses it', async () => {
    const srv = mailServer()
    srv.on('Email/send', () => { throw new Error('destinatário inválido') })
    const { container } = write()
    type(container, '#compose-to', 'isto nao e um endereco')
    writeBody(container, 'texto que não pode se perder')
    fireEvent.click(screen.getByText('Enviar'))
    await settle()
    expect(said()).toEqual([['destinatário inválido', 'error']])
    expect(composer()).not.toBeNull()
    expect(editor(container).innerHTML).toBe('<p>texto que não pode se perder</p>')
    expect((screen.getByText('Enviar').closest('button') as HTMLButtonElement).disabled).toBe(false)
  })

  it('Ctrl+Enter sends', async () => {
    const srv = mailServer()
    const { container } = write()
    type(container, '#compose-to', ANA.email)
    fireEvent.keyDown(editor(container), { key: 'Enter', ctrlKey: true })
    await settle()
    expect(srv.argsOf('Email/send')).toHaveLength(1)
  })

  it('sends once when the shortcut is pressed again before the first answer', async () => {
    const srv = mailServer()
    const { container } = write()
    type(container, '#compose-to', ANA.email)
    fireEvent.keyDown(editor(container), { key: 'Enter', metaKey: true })
    fireEvent.keyDown(editor(container), { key: 'Enter', metaKey: true })
    fireEvent.click(container.querySelector('.composer-foot .btn.primary')!)
    await settle()
    expect(srv.argsOf('Email/send')).toHaveLength(1)
    expect(said()).toEqual([['Mensagem enviada', 'info']])
  })
})

describe('Composer: drafts', () => {
  it('closing saves a draft instead of losing the text', async () => {
    const srv = mailServer()
    const { container } = write()
    type(container, '#compose-subject', 'Ideias')
    writeBody(container, 'rascunho')
    fireEvent.click(screen.getByLabelText('Fechar e salvar rascunho'))
    await settle()
    expect(srv.argsOf('Email/saveDraft')[0]).toMatchObject({ to: [], subject: 'Ideias', html: '<p>rascunho</p>' })
    expect(srv.argsOf('Email/send')).toEqual([])
    expect(composer()).toBeNull()
    expect(said()).toEqual([['Rascunho salvo', 'info']])
  })

  it('saves one draft when close is clicked twice, and none while the message is being sent', async () => {
    const srv = mailServer()
    const { container } = write()
    fireEvent.click(screen.getByLabelText('Fechar e salvar rascunho'))
    fireEvent.click(screen.getByLabelText('Fechar e salvar rascunho'))
    await settle()
    expect(srv.argsOf('Email/saveDraft')).toHaveLength(1)
    container.remove()

    openComposer('new')
    const again = render(() => <Composer />)
    type(again.container, '#compose-to', ANA.email)
    fireEvent.click(again.container.querySelector('.composer-foot .btn.primary')!)
    fireEvent.click(again.container.querySelector('[aria-label="Fechar e salvar rascunho"]')!)
    await settle()
    expect(srv.argsOf('Email/send')).toHaveLength(1)
    expect(srv.argsOf('Email/saveDraft')).toHaveLength(1)
  })

  it('stays open when the draft cannot be saved', async () => {
    const srv = mailServer()
    srv.on('Email/saveDraft', () => { throw new Error('sem espaço na caixa') })
    write()
    fireEvent.click(screen.getByLabelText('Fechar e salvar rascunho'))
    await settle()
    expect(composer()).not.toBeNull()
    expect(said()).toEqual([['sem espaço na caixa', 'error']])
  })

  it('discarding sends and saves nothing', async () => {
    const srv = mailServer()
    write()
    fireEvent.click(screen.getByLabelText('Descartar'))
    await settle()
    expect(composer()).toBeNull()
    expect(srv.calls).toEqual([])
  })

  it('Escape folds the window away and a click on its title brings it back', () => {
    const { container } = write()
    fireEvent.keyDown(editor(container), { key: 'Escape' })
    expect(container.querySelector('.composer.min')).not.toBeNull()
    expect(container.querySelector('#compose-to')).toBeNull()
    fireEvent.click(container.querySelector('.composer-head')!)
    expect(container.querySelector('.composer.min')).toBeNull()
    expect(container.querySelector('#compose-to')).not.toBeNull()
  })
})

describe('Composer: attachments', () => {
  const file = (name: string, size = 2048) => {
    const f = new File(['x'], name, { type: 'application/pdf' })
    Object.defineProperty(f, 'size', { value: size })
    return f
  }
  const attach = (c: HTMLElement, ...files: File[]) => fireEvent.change(c.querySelector('input[type=file]')!, { target: { files } })

  it('uploads a file and sends its id with the message', async () => {
    const srv = mailServer()
    const { container } = write()
    type(container, '#compose-to', ANA.email)
    attach(container, file('relatorio.pdf'))
    await settle()
    expect(container.querySelector('.composer-files')!.textContent).toBe('relatorio.pdf2 KB')
    fireEvent.click(screen.getByText('Enviar'))
    await settle()
    expect(srv.requests.map((r) => r.route)).toEqual(['POST /api/upload'])
    expect(srv.argsOf('Email/send')[0].attachments).toEqual(['up1'])
  })

  it('waits for an upload that has not finished', async () => {
    const srv = mailServer()
    const { container } = write()
    type(container, '#compose-to', ANA.email)
    attach(container, file('relatorio.pdf'))
    expect(container.querySelector('.att.pending')!.textContent).toContain('enviando…')
    fireEvent.click(screen.getByText('Enviar'))
    expect(said()).toEqual([['Aguarde o envio dos anexos', 'error']])
    await settle()
    expect(srv.argsOf('Email/send')).toEqual([])
  })

  it('refuses a file over 25 MB without sending it anywhere', async () => {
    const srv = mailServer()
    const { container } = write()
    attach(container, file('video.mp4', 25 * 1024 * 1024 + 1), file('relatorio.pdf'))
    await settle()
    expect(said()).toEqual([['video.mp4 é maior que 25 MB', 'error']])
    expect(srv.requests).toHaveLength(1)
    expect(container.querySelectorAll('.composer-files .att')).toHaveLength(1)
  })

  it('takes a file off the list when its upload fails', async () => {
    const srv = mailServer()
    srv.route('POST /api/upload', () => ({ status: 413, body: { error: 'arquivo grande demais' } }))
    const { container } = write()
    attach(container, file('relatorio.pdf'))
    await settle()
    expect(said()).toEqual([['arquivo grande demais', 'error']])
    expect(container.querySelector('.composer-files')).toBeNull()
  })

  it('a removed file does not go with the message', async () => {
    const srv = mailServer()
    const { container } = write()
    type(container, '#compose-to', ANA.email)
    attach(container, file('a.pdf'), file('b.pdf'))
    await settle()
    fireEvent.click(container.querySelectorAll('.composer-files .att button')[0])
    fireEvent.click(screen.getByText('Enviar'))
    await settle()
    expect(srv.argsOf('Email/send')[0].attachments).toEqual(['up2'])
  })
})

describe('Composer: pasted content', () => {
  it('cleans pasted HTML before it enters the message', () => {
    const exec = vi.fn()
    document.execCommand = exec
    const { container } = write()
    const html = '<p style="position:fixed" class="x" onclick="steal()">Colado</p><img src="https://rastreador.exemplo.test/p.gif"><script>steal()</script><svg onload="steal()"></svg>'
    const ev = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(ev, 'clipboardData', { value: { getData: (t: string) => (t === 'text/html' ? html : 'Colado') } })
    editor(container).dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(true)
    expect(exec).toHaveBeenCalledWith('insertHTML', false, '<p>Colado</p>')
  })

  it('leaves plain text to the browser', () => {
    const exec = vi.fn()
    document.execCommand = exec
    const { container } = write()
    const ev = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(ev, 'clipboardData', { value: { getData: (t: string) => (t === 'text/html' ? '' : 'só texto') } })
    editor(container).dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(false)
    expect(exec).not.toHaveBeenCalled()
  })
})

describe('Composer: links', () => {
  /** The composer with one word selected in the body, and the link button pressed. */
  async function linking() {
    const exec = vi.fn()
    document.execCommand = exec
    const ask = vi.spyOn(window, 'prompt')
    openComposer('new')
    const { container } = render(() => (
      <>
        <Composer />
        <Dialogs />
      </>
    ))
    writeBody(container, 'Veja o site')
    const text = editor(container).querySelector('p')!.firstChild!
    const range = document.createRange()
    range.setStart(text, 7)
    range.setEnd(text, 11)
    getSelection()!.removeAllRanges()
    getSelection()!.addRange(range)
    fireEvent.mouseDown(screen.getByLabelText('Link'))
    await settle()
    return { container, exec, ask, address: screen.getByLabelText('Endereço do link') as HTMLInputElement }
  }
  const accept = () => fireEvent.click(screen.getByRole('button', { name: 'Inserir' }))

  it('asks for the address in a dialog of the app and links the words that were selected', async () => {
    const { exec, ask, address } = await linking()
    getSelection()!.removeAllRanges() // the field takes the selection away from the text, as a browser does
    fireEvent.input(address, { target: { value: 'https://roosty.dev/docs' } })
    accept()
    await settle()
    expect(ask).not.toHaveBeenCalled()
    expect(exec).toHaveBeenCalledWith('createLink', false, 'https://roosty.dev/docs')
    expect(getSelection()!.toString()).toBe('site')
    expect(screen.queryByLabelText('Endereço do link')).toBeNull()
  })

  it.each(['javascript:alert(1)', 'data:text/html,<script>steal()</script>', 'roosty.dev', 'file:///etc/passwd'])('refuses %s as an address', async (bad) => {
    const { exec, address } = await linking()
    fireEvent.input(address, { target: { value: bad } })
    accept()
    await settle()
    expect(screen.getByRole('alert').textContent).toBe('O endereço precisa começar com https:// ou http://')
    expect(exec).not.toHaveBeenCalled()
  })

  it('changes nothing when the user gives up', async () => {
    const { exec, address } = await linking()
    fireEvent.input(address, { target: { value: 'https://roosty.dev' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    await settle()
    expect(exec).not.toHaveBeenCalled()
  })
})

describe('Composer: forwarding with the attachments of the original', () => {
  const PDF = { index: 2, name: 'proposta.pdf', type: 'application/pdf', size: 2048, inline: false }
  const CSV = { index: 3, name: 'planilha.csv', type: 'text/csv', size: 512, inline: false }
  const LOGO = { index: 4, name: 'logo.png', type: 'image/png', size: 900, inline: true }
  const forwarding = (...attachments: typeof PDF[]) => {
    reading({ attachments })
    openComposer('forward')
    return render(() => <Composer />)
  }
  const chips = (c: HTMLElement) => [...c.querySelectorAll('.composer-files .att')].map((e) => e.textContent)

  it('a forward takes the attachments of the message, but not the images of its text', () => {
    reading({ attachments: [PDF, LOGO, CSV] })
    openComposer('forward')
    expect(composer()!.forward).toEqual({ mailbox: 'INBOX', id: 7, parts: [PDF, CSV] })
  })

  it('names the folder the message is in, which is not always the one on the screen', () => {
    const m = summary(7, { mailbox: 'Projetos' })
    setView({ mailbox: 'INBOX', title: 'Favoritos', flagged: true })
    setSelected(m)
    setBody(bodyOf(m, {}, { attachments: [PDF] }))
    openComposer('forward')
    expect(composer()!.forward).toEqual({ mailbox: 'Projetos', id: 7, parts: [PDF] })
  })

  it.each(['reply', 'replyAll', 'new'] as const)('a %s takes none', (mode) => {
    reading({ attachments: [PDF] })
    openComposer(mode)
    expect(composer()!.forward).toBeUndefined()
  })

  it('a forward of a message without attachments takes none', async () => {
    const srv = mailServer()
    const { container } = forwarding()
    expect(composer()!.forward).toBeUndefined()
    expect(container.querySelector('.composer-files')).toBeNull()
    type(container, '#compose-to', ANA.email)
    fireEvent.click(screen.getByText('Enviar'))
    await settle()
    expect('forward' in srv.argsOf('Email/send')[0]).toBe(false)
  })

  it('shows them with the files to send and says which message they come from when sending', async () => {
    const srv = mailServer()
    const { container } = forwarding(PDF, CSV)
    expect(chips(container)).toEqual(['proposta.pdf2 KB', 'planilha.csv512 B'])
    type(container, '#compose-to', ANA.email)
    fireEvent.click(screen.getByText('Enviar'))
    await settle()
    const sent = srv.argsOf('Email/send')[0]
    expect(sent.forward).toEqual({ mailbox: 'INBOX', id: 7, parts: [2, 3] })
    expect(sent.attachments).toEqual([])
    expect(srv.requests).toEqual([]) // nothing is downloaded or uploaded again
  })

  it('one taken off the list stays behind', async () => {
    const srv = mailServer()
    const { container } = forwarding(PDF, CSV)
    fireEvent.click(screen.getByLabelText('Remover proposta.pdf'))
    expect(chips(container)).toEqual(['planilha.csv512 B'])
    type(container, '#compose-to', ANA.email)
    fireEvent.click(screen.getByText('Enviar'))
    await settle()
    expect(srv.argsOf('Email/send')[0].forward).toEqual({ mailbox: 'INBOX', id: 7, parts: [3] })
  })

  it('with all of them taken off, the message goes as one without a forward', async () => {
    const srv = mailServer()
    const { container } = forwarding(PDF)
    fireEvent.click(screen.getByLabelText('Remover proposta.pdf'))
    expect(container.querySelector('.composer-files')).toBeNull()
    type(container, '#compose-to', ANA.email)
    fireEvent.click(screen.getByText('Enviar'))
    await settle()
    expect('forward' in srv.argsOf('Email/send')[0]).toBe(false)
  })

  it('new files go along with the ones of the original', async () => {
    const srv = mailServer()
    const { container } = forwarding(PDF)
    fireEvent.change(container.querySelector('input[type=file]')!, { target: { files: [new File(['x'], 'relatorio.pdf', { type: 'application/pdf' })] } })
    await settle()
    expect(chips(container)).toHaveLength(2)
    type(container, '#compose-to', ANA.email)
    fireEvent.click(screen.getByText('Enviar'))
    await settle()
    const sent = srv.argsOf('Email/send')[0]
    expect([sent.attachments, sent.forward.parts]).toEqual([['up1'], [2]])
  })

  it('a draft of the forward keeps them too', async () => {
    const srv = mailServer()
    forwarding(PDF, CSV)
    fireEvent.click(screen.getByLabelText('Fechar e salvar rascunho'))
    await settle()
    expect(srv.argsOf('Email/saveDraft')[0].forward).toEqual({ mailbox: 'INBOX', id: 7, parts: [2, 3] })
  })

  it('keeps pointing at the original after the user opens another message', async () => {
    const srv = mailServer()
    const { container } = forwarding(PDF)
    setSelected(summary(9))
    setBody(bodyOf(summary(9)))
    type(container, '#compose-to', ANA.email)
    fireEvent.click(screen.getByText('Enviar'))
    await settle()
    expect(srv.argsOf('Email/send')[0].forward).toEqual({ mailbox: 'INBOX', id: 7, parts: [2] })
  })
})
