import { fireEvent, render, screen } from '@solidjs/testing-library'
import { beforeEach, describe, expect, it } from 'vitest'
import { settle } from '../test/server'
import { askConfirm, askText, dialogOpen, Dialogs, dismissDialog, askChoice, type Choice, showText } from './Dialog'

/** The page under the dialog: a button that had the focus before it opened. */
function page() {
  const view = render(() => (
    <>
      <button id="opener">Nova pasta</button>
      <Dialogs />
    </>
  ))
  ;(view.container.querySelector('#opener') as HTMLElement).focus()
  return view
}
const dialog = () => screen.queryByRole('dialog')
const input = () => dialog()!.querySelector('input') as HTMLInputElement
const type = (value: string) => fireEvent.input(input(), { target: { value } })
const submit = () => fireEvent.submit(dialog()!.querySelector('form')!)
const key = (k: string, more: Record<string, unknown> = {}) => fireEvent.keyDown(document.activeElement || document.body, { key: k, ...more })

const folder = { title: 'Nova pasta', label: 'Nome da pasta', confirm: 'Criar' }

beforeEach(() => {
  document.body.focus()
})

describe('askText', () => {
  it('opens a labelled modal dialog with the cursor in the field', async () => {
    page()
    expect(dialog()).toBeNull()
    expect(dialogOpen()).toBe(false)
    const answer = askText({ ...folder, placeholder: 'Ex.: Clientes' })
    await settle()
    const d = dialog()!
    expect(d.getAttribute('aria-modal')).toBe('true')
    expect(document.getElementById(d.getAttribute('aria-labelledby')!)!.textContent).toBe('Nova pasta')
    expect(screen.getByLabelText('Nome da pasta')).toBe(input())
    expect(input().placeholder).toBe('Ex.: Clientes')
    expect(document.activeElement).toBe(input())
    expect(dialogOpen()).toBe(true)
    key('Escape')
    await answer
  })

  it('answers with what was typed, without the spaces around it, and closes', async () => {
    page()
    const answer = askText(folder)
    await settle()
    type('  Clientes 2027 ')
    submit()
    expect(await answer).toBe('Clientes 2027')
    expect(dialog()).toBeNull()
    expect(dialogOpen()).toBe(false)
  })

  it('starts from a value when one is given, selected to be replaced', async () => {
    page()
    const answer = askText({ ...folder, title: 'Renomear pasta', value: 'Clientes' })
    await settle()
    expect(input().value).toBe('Clientes')
    expect([input().selectionStart, input().selectionEnd]).toEqual([0, 8])
    submit()
    expect(await answer).toBe('Clientes')
  })

  it('does not accept an empty answer', async () => {
    page()
    const answer = askText(folder)
    await settle()
    const ok = screen.getByRole('button', { name: 'Criar' }) as HTMLButtonElement
    expect(ok.disabled).toBe(true)
    type('   ')
    expect(ok.disabled).toBe(true)
    submit()
    expect(dialog()).not.toBeNull()
    type('a')
    expect(ok.disabled).toBe(false)
    key('Escape')
    expect(await answer).toBeNull()
  })

  it('explains an answer that is not valid and keeps the dialog open', async () => {
    page()
    const answer = askText({
      title: 'Inserir link', label: 'Endereço', confirm: 'Inserir',
      validate: (v) => (/^https?:\/\//i.test(v) ? undefined : 'O endereço precisa começar com https:// ou http://'),
    })
    await settle()
    type('javascript:alert(1)')
    submit()
    expect(screen.getByRole('alert').textContent).toBe('O endereço precisa começar com https:// ou http://')
    expect(input().getAttribute('aria-invalid')).toBe('true')
    expect(input().getAttribute('aria-describedby')).toBe(screen.getByRole('alert').id)
    type('https://roosty.dev')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(input().getAttribute('aria-invalid')).toBe('false')
    submit()
    expect(await answer).toBe('https://roosty.dev')
  })

  it.each([
    ['Escape', () => key('Escape')],
    ['the cancel button', () => fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))],
    ['a click outside', () => fireEvent.mouseDown(document.querySelector('.modal-scrim')!)],
  ])('%s gives up without an answer', async (_how, act) => {
    page()
    const answer = askText(folder)
    await settle()
    type('Clientes')
    act()
    expect(await answer).toBeNull()
    expect(dialog()).toBeNull()
  })

  it('a click inside the dialog does not close it', async () => {
    page()
    const answer = askText(folder)
    await settle()
    fireEvent.mouseDown(dialog()!)
    fireEvent.mouseDown(input())
    expect(dialog()).not.toBeNull()
    key('Escape')
    await answer
  })

  it('gives the focus back to where it was', async () => {
    const { container } = page()
    const answer = askText(folder)
    await settle()
    key('Escape')
    await answer
    await settle()
    expect(document.activeElement).toBe(container.querySelector('#opener'))
  })

  it('keeps Tab inside the dialog', async () => {
    page()
    const answer = askText(folder)
    await settle()
    type('Clientes')
    const cancel = screen.getByRole('button', { name: 'Cancelar' })
    const ok = screen.getByRole('button', { name: 'Criar' })
    ok.focus()
    key('Tab')
    expect(document.activeElement).toBe(input())
    key('Tab', { shiftKey: true })
    expect(document.activeElement).toBe(ok)
    cancel.focus()
    key('Tab')
    expect(document.activeElement).toBe(cancel) // the browser moves it: not the first nor the last
    key('Escape')
    await answer
  })

  it('a new question replaces the one on screen, which gets no answer', async () => {
    page()
    const first = askText(folder)
    await settle()
    const second = askText({ title: 'Inserir link', label: 'Endereço' })
    expect(await first).toBeNull()
    await settle()
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(screen.getByLabelText('Endereço')).toBe(input())
    expect(input().value).toBe('')
    key('Escape')
    expect(await second).toBeNull()
  })
})

describe('askConfirm', () => {
  const empty = { title: 'Esvaziar a Lixeira?', message: '12 mensagens serão excluídas para sempre.', confirm: 'Esvaziar', danger: true }

  it('shows the question and answers yes only on the confirm button', async () => {
    page()
    const answer = askConfirm(empty)
    await settle()
    const d = dialog()!
    expect(d.getAttribute('role')).toBe('dialog')
    expect(document.getElementById(d.getAttribute('aria-describedby')!)!.textContent).toBe('12 mensagens serão excluídas para sempre.')
    const ok = screen.getByRole('button', { name: 'Esvaziar' })
    expect(ok.classList.contains('danger')).toBe(true)
    fireEvent.click(ok)
    expect(await answer).toBe(true)
    expect(dialog()).toBeNull()
  })

  it('starts on the button that destroys nothing', async () => {
    page()
    const answer = askConfirm(empty)
    await settle()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancelar' }))
    key('Escape')
    expect(await answer).toBe(false)
  })

  it('starts on the confirm button when nothing is destroyed', async () => {
    page()
    const answer = askConfirm({ title: 'Marcar todas como lidas?', message: '34 mensagens em Entrada.', confirm: 'Marcar' })
    await settle()
    const ok = screen.getByRole('button', { name: 'Marcar' })
    expect(document.activeElement).toBe(ok)
    expect(ok.classList.contains('danger')).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(await answer).toBe(false)
  })

  it('shows the message as text', async () => {
    page()
    const answer = askConfirm({ title: 'Excluir a pasta <b>X</b>?', message: '<img src=x onerror=steal()> some' })
    await settle()
    expect(dialog()!.querySelector('img, b')).toBeNull()
    expect(dialog()!.textContent).toContain('<img src=x onerror=steal()> some')
    key('Escape')
    await answer
  })
})

describe('askChoice', () => {
  const FOLDERS = [
    { id: 'Archive', label: 'Arquivo', icon: 'archive' },
    { id: 'Clientes', label: 'Clientes' },
    { id: 'Projetos/Acao', label: 'Projetos / Ação' },
    { id: 'Junk', label: 'Spam' },
  ]
  const open = (extra = {}) => {
    let answer: Choice | null | undefined
    render(() => (
      <>
        <button>Mover</button>
        <Dialogs />
      </>
    ))
    const opener = screen.getByText('Mover')
    opener.focus()
    askChoice({ title: 'Mover para', label: 'Buscar pasta', options: FOLDERS, empty: 'Nenhuma pasta com esse nome.', ...extra }).then((a) => { answer = a })
    const input = screen.getByLabelText('Buscar pasta') as HTMLInputElement
    return { opener, input, answer: async () => { await Promise.resolve(); await Promise.resolve(); return answer } }
  }
  const options = () => screen.queryAllByRole('option').map((o) => o.textContent)
  const active = () => screen.queryAllByRole('option').filter((o) => o.getAttribute('aria-selected') === 'true').map((o) => o.textContent)
  const type = (input: HTMLInputElement, value: string) => fireEvent.input(input, { target: { value } })

  it('shows the options under a search field that has the focus, as a combobox', () => {
    const { input } = open()
    const dialog = screen.getByRole('dialog')
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(dialog.textContent).toContain('Mover para')
    expect(document.activeElement).toBe(input)
    expect(input.getAttribute('role')).toBe('combobox')
    expect(input.getAttribute('aria-expanded')).toBe('true')
    const list = screen.getByRole('listbox')
    expect(input.getAttribute('aria-controls')).toBe(list.id)
    expect(options()).toEqual(['Arquivo', 'Clientes', 'Projetos / Ação', 'Spam'])
    expect(active()).toEqual(['Arquivo'])
    expect(input.getAttribute('aria-activedescendant')).toBe(screen.getAllByRole('option')[0].id)
    expect(screen.getAllByRole('option')[0].querySelector('svg')).not.toBeNull()
  })

  it('typing filters, whatever the case or the accents, and the first match is the active one', () => {
    const { input } = open()
    type(input, 'ACAO')
    expect(options()).toEqual(['Projetos / Ação'])
    expect(active()).toEqual(['Projetos / Ação'])
    type(input, 'e')
    expect(options()).toEqual(['Clientes', 'Projetos / Ação'])
    expect(active()).toEqual(['Clientes'])
    type(input, '  ')
    expect(options()).toHaveLength(4)
  })

  it('the arrows move the active option and go around, with the focus still in the field', () => {
    const { input } = open()
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(active()).toEqual(['Clientes'])
    fireEvent.keyDown(input, { key: 'ArrowUp' })
    fireEvent.keyDown(input, { key: 'ArrowUp' })
    expect(active()).toEqual(['Spam'])
    expect(input.getAttribute('aria-activedescendant')).toBe(screen.getAllByRole('option')[3].id)
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(active()).toEqual(['Arquivo'])
    expect(document.activeElement).toBe(input)
  })

  it('typing after moving down goes back to the first match', async () => {
    const { input, answer } = open()
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    type(input, 'e')
    expect(active()).toEqual(['Clientes'])
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(await answer()).toEqual({ id: 'Clientes' })
  })

  it('Enter answers with the active option and gives the focus back', async () => {
    const { opener, input, answer } = open()
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(await answer()).toEqual({ id: 'Clientes' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })

  it('a click answers with that option', async () => {
    const { answer } = open()
    fireEvent.click(screen.getByRole('option', { name: 'Spam' }))
    expect(await answer()).toEqual({ id: 'Junk' })
  })

  it('the pointer over an option makes it the active one', () => {
    open()
    fireEvent.mouseMove(screen.getByRole('option', { name: 'Spam' }))
    expect(active()).toEqual(['Spam'])
  })

  it.each([
    ['Escape', (input: HTMLInputElement) => fireEvent.keyDown(input, { key: 'Escape' })],
    ['Cancelar', () => fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))],
    ['a press outside', () => fireEvent.mouseDown(document.querySelector('.dialog-scrim')!)],
  ])('%s answers null', async (_name, giveUp) => {
    const { input, answer } = open()
    giveUp(input)
    expect(await answer()).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('says so when nothing matches, and Enter does nothing then', async () => {
    const { input, answer } = open()
    type(input, 'zzz')
    expect(options()).toEqual([])
    expect(screen.getByRole('status').textContent).toBe('Nenhuma pasta com esse nome.')
    expect(input.hasAttribute('aria-activedescendant')).toBe(false)
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(await answer()).toBeUndefined()
    expect(screen.queryByRole('dialog')).not.toBeNull()
  })

  describe('with the offer to create', () => {
    const create = (text: string) => `Criar a pasta “${text}”`

    it('offers the typed text as a new option, after the matches', async () => {
      const { input, answer } = open({ create })
      expect(options()).toHaveLength(4) // nothing typed, nothing to create
      type(input, ' Cli ')
      expect(options()).toEqual(['Clientes', 'Criar a pasta “Cli”'])
      expect(active()).toEqual(['Clientes'])
      fireEvent.keyDown(input, { key: 'ArrowDown' })
      fireEvent.keyDown(input, { key: 'Enter' })
      expect(await answer()).toEqual({ create: 'Cli' })
    })

    it('is the only option, and the active one, when nothing matches', async () => {
      const { input, answer } = open({ create })
      type(input, 'Fiscal 2027')
      expect(options()).toEqual(['Criar a pasta “Fiscal 2027”'])
      expect(screen.queryByRole('status')).toBeNull()
      fireEvent.click(screen.getByRole('option'))
      expect(await answer()).toEqual({ create: 'Fiscal 2027' })
    })

    it('does not offer to create what already exists, whatever the case or the accents', () => {
      const { input } = open({ create })
      type(input, 'clientes')
      expect(options()).toEqual(['Clientes'])
      type(input, 'projetos / acao')
      expect(options()).toEqual(['Projetos / Ação'])
    })

    it('shows the typed text as text, never as markup', () => {
      const { input } = open({ create })
      type(input, '<img src=x onerror=alert(1)>')
      expect(options()).toEqual(['Criar a pasta “<img src=x onerror=alert(1)>”'])
      expect(screen.getByRole('dialog').querySelector('img')).toBeNull()
    })
  })

  it('keeps the focus inside with Tab', () => {
    const { input } = open()
    const cancel = screen.getByRole('button', { name: 'Cancelar' })
    cancel.focus()
    const ev = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    cancel.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(input)
  })

  it('counts as an open dialog, and can be dismissed', async () => {
    const { answer } = open()
    expect(dialogOpen()).toBe(true)
    dismissDialog()
    expect(await answer()).toBeNull()
    expect(dialogOpen()).toBe(false)
  })
})

describe('showText', () => {
  const source = 'Subject: Oi\r\n\r\n<script>alert(1)</script><img src=x onerror=alert(2)>'

  it('shows the text as text: nothing in it becomes part of the page', async () => {
    page()
    showText({ title: 'Código-fonte da mensagem', text: source })
    const d = await screen.findByRole('dialog', { name: 'Código-fonte da mensagem' })
    const pre = d.querySelector('pre')!
    expect(pre.textContent).toBe(source)
    expect(pre.children).toHaveLength(0)
    expect(d.querySelector('script, img')).toBeNull()
  })

  it('closes with its button, and with Esc, and then answers', async () => {
    page()
    let closed = 0
    showText({ title: 'Fonte', text: 'a' }).then(() => closed++)
    fireEvent.click(await screen.findByRole('button', { name: 'Fechar' }))
    await Promise.resolve()
    expect([dialog(), closed]).toEqual([null, 1])
    showText({ title: 'Fonte', text: 'a' }).then(() => closed++)
    await screen.findByRole('dialog')
    key('Escape')
    await Promise.resolve()
    expect([dialog(), closed]).toEqual([null, 2])
  })

  it('starts on the text, which scrolls with the keyboard, and Tab stays inside', async () => {
    page()
    showText({ title: 'Fonte', text: 'a', action: { label: 'Baixar .eml', run: () => {} } })
    const d = await screen.findByRole('dialog')
    const pre = d.querySelector('pre')!
    expect(pre.getAttribute('tabindex')).toBe('0')
    expect(pre.getAttribute('aria-label')).toBe('Fonte')
    expect(document.activeElement).toBe(pre)
    const close = screen.getByRole('button', { name: 'Fechar' })
    close.focus()
    key('Tab')
    expect(document.activeElement).toBe(pre)
    key('Tab', { shiftKey: true })
    expect(document.activeElement).toBe(close)
  })

  it('shows a note when there is one, and an action that leaves the text open', async () => {
    page()
    let ran = 0
    showText({ title: 'Fonte', text: 'a', note: 'Só o começo da mensagem.', action: { label: 'Baixar .eml', run: () => ran++ } })
    const d = await screen.findByRole('dialog')
    expect(d.textContent).toContain('Só o começo da mensagem.')
    fireEvent.click(screen.getByRole('button', { name: 'Baixar .eml' }))
    expect(ran).toBe(1)
    expect(dialog()).not.toBeNull()
  })

  it('has no note and no second button unless asked', async () => {
    page()
    showText({ title: 'Fonte', text: 'a' })
    const d = await screen.findByRole('dialog')
    expect(d.querySelector('.dialog-text')).toBeNull()
    expect(Array.from(d.querySelectorAll('button')).map((b) => b.textContent)).toEqual(['Fechar'])
  })
})
