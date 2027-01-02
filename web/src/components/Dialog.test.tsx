import { fireEvent, render, screen } from '@solidjs/testing-library'
import { beforeEach, describe, expect, it } from 'vitest'
import { settle } from '../test/server'
import { askConfirm, askText, dialogOpen, Dialogs } from './Dialog'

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
