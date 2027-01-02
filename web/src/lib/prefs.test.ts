import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeServer } from '../test/server'
import { applyUserTheme, loadBranding, me, setBrand, setMe, setToasts, toasts, updatePrefs } from './state'

const root = () => document.documentElement

describe('updatePrefs', () => {
  beforeEach(() => {
    setBrand(null)
    setToasts([])
    setMe({ email: 'marina@roosty.test', prefs: { theme: 'claro', signature: 'Marina' } })
    vi.useFakeTimers()
  })

  it('changes the screen at once and saves once after the user stops', async () => {
    const srv = fakeServer()
    srv.route('PUT /api/prefs', () => ({ body: { ok: true } }))
    updatePrefs({ density: 'compact' })
    updatePrefs({ fontSize: 'large' })
    updatePrefs({ theme: 'bege' })
    expect(me()?.prefs).toEqual({ theme: 'bege', signature: 'Marina', density: 'compact', fontSize: 'large' })
    expect([root().dataset.density, root().dataset.fontSize]).toEqual(['compact', 'large'])
    expect(srv.requests).toEqual([])
    await vi.advanceTimersByTimeAsync(500)
    expect(srv.requests).toEqual([{ route: 'PUT /api/prefs', body: { theme: 'bege', signature: 'Marina', density: 'compact', fontSize: 'large' } }])
  })

  it('tells the user when saving fails', async () => {
    const srv = fakeServer()
    srv.route('PUT /api/prefs', () => ({ status: 400, body: { error: 'preferências inválidas' } }))
    updatePrefs({ density: 'compact' })
    await vi.advanceTimersByTimeAsync(500)
    expect(toasts().map((t) => [t.text, t.kind])).toEqual([['preferências inválidas', 'error']])
  })

  it('does nothing without a signed-in user', async () => {
    const srv = fakeServer()
    setMe(null)
    updatePrefs({ density: 'compact' })
    await vi.advanceTimersByTimeAsync(500)
    expect([me(), srv.requests]).toEqual([null, []])
  })
})

describe('applyUserTheme', () => {
  it('falls back to comfortable density and normal text', () => {
    setBrand(null)
    setMe({ email: 'marina@roosty.test', prefs: {} })
    applyUserTheme()
    expect([root().dataset.density, root().dataset.fontSize]).toEqual(['comfortable', 'normal'])
  })
})

describe('loadBranding', () => {
  beforeEach(() => {
    setBrand(null)
    setMe(null)
    document.head.querySelectorAll('style').forEach((s) => s.remove())
  })

  it('takes the name and the custom style of the instance, as text', async () => {
    const srv = fakeServer()
    const css = '.login-card::after{content:"</style><script>window.hacked=1</script>"}'
    srv.route('GET /api/branding', () => ({ body: { name: 'Correio Exemplo', accent: '', defaultTheme: 'bege', themes: [], customCss: css, links: {}, logos: [] } }))
    await loadBranding()
    expect(document.title).toBe('Correio Exemplo')
    const style = document.head.querySelector('style')!
    expect(style.textContent).toBe(css)
    expect(document.querySelector('script')).toBeNull()
    expect((window as any).hacked).toBeUndefined()
  })

  it('still shows the default theme when the server does not answer', async () => {
    fakeServer()
    root().removeAttribute('style')
    await loadBranding()
    expect(root().style.length).toBeGreaterThan(0)
  })
})
