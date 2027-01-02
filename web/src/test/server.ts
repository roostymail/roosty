// A stand-in for the Roosty server in component and store tests: it answers
// fetch calls and keeps what was asked, so a test can check both.
import { vi } from 'vitest'

type Args = Record<string, any>
export type Handler = (args: Args) => unknown
export interface Call { method: string; args: Args }

export interface FakeServer {
  /** API method calls, in the order they arrived. */
  calls: Call[]
  /** How many requests carried those calls: one request can carry several. */
  batches: number
  /** Other requests, as "PUT /api/prefs", with their JSON body. */
  requests: { route: string; body: any }[]
  /** Sets or replaces the answer of an API method. Throw to answer with a method error. */
  on(method: string, handler: Handler): void
  /** Sets the answer of a plain route, as "POST /api/auth/login". */
  route(route: string, answer: (body: any) => { status?: number; body?: unknown }): void
  /** Args of every call to a method. */
  argsOf(method: string): Args[]
}

function json(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response
}

export function fakeServer(handlers: Record<string, Handler> = {}): FakeServer {
  const methods = new Map(Object.entries(handlers))
  const routes = new Map<string, (body: any) => { status?: number; body?: unknown }>()
  const srv: FakeServer = {
    calls: [],
    batches: 0,
    requests: [],
    on: (m, h) => void methods.set(m, h),
    route: (r, a) => void routes.set(r, a),
    argsOf: (m) => srv.calls.filter((c) => c.method === m).map((c) => c.args),
  }
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined
    const verb = init.method || 'GET'
    if (url !== '/api' || verb !== 'POST') {
      srv.requests.push({ route: `${verb} ${url}`, body })
      const answer = routes.get(`${verb} ${url}`)
      if (!answer) return json(404, { error: `rota não encontrada: ${verb} ${url}` })
      const a = answer(body)
      return json(a.status ?? 200, a.body ?? {})
    }
    // Like the real server: "#key" takes its value from an earlier result.
    srv.batches++
    const byTag: Record<string, any> = {}
    const results = (body.calls as [string, Args, string][]).map(([method, raw, tag]) => {
      const args: Args = {}
      for (const [k, v] of Object.entries(raw)) {
        if (k.startsWith('#')) args[k.slice(1)] = byTag[v.resultOf]?.[v.path.replace(/^\//, '')]
        else args[k] = v
      }
      srv.calls.push({ method, args })
      const h = methods.get(method)
      let res: unknown
      try {
        res = h ? h(args) : { error: `método desconhecido: ${method}` }
      } catch (e) {
        res = { error: (e as Error).message }
      }
      byTag[tag] = res
      return [method, res, tag]
    })
    return json(200, { results })
  })
  return srv
}

/** Lets pending promises and effects settle. */
export const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0))
}
