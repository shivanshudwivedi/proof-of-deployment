import { randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { z } from 'zod'
import { FilterSchema } from '../contract.ts'
import type { Fault } from './faults.ts'
import { audience } from './people.ts'
import type { ApiSnapshot } from '../gate/readers.ts'
import { apiView, seededStore, type Campaign, type Store } from './store.ts'
import { editorPage, listPage, loginPage } from './ui.ts'

export const AGENT = 'agent@example.com'
export const SLOW_COMMIT_MS = 900

export interface Platform {
  url: string
  /** Read-only. The agent is never given this. */
  readToken: string
  /** Can launch, through the API only. The agent is never given this either. */
  launchToken: string
  store: Store
  close(): Promise<void>
}

const CreateBody = z.object({ name: z.string().min(1), ref: z.string().min(1) })
const SaveBody = z.object({ filters: z.array(FilterSchema), subject: z.string() })

export async function startPlatform(fault: Fault = 'none', port = 0): Promise<Platform> {
  const store = seededStore()
  const readToken = randomUUID()
  const launchToken = randomUUID()
  const sessions = new Set<string>()
  const timers = new Set<NodeJS.Timeout>()
  let creates = 0
  let saves = 0

  const snapshot = (): ApiSnapshot => ({ asOf: Date.now(), campaigns: store.all().map(apiView) })
  const atBoot = snapshot()

  function save(target: Campaign, body: z.infer<typeof SaveBody>): void {
    let { filters } = body
    let { subject } = body
    if (fault === 'silent_save_failure') return
    if (fault === 'wrong_target') target = store.all()[0]!
    if (fault === 'dropped_filter') filters = filters.slice(0, -1)
    if (fault === 'reordered_filters') filters = [...filters].reverse()
    if (fault === 'wrong_operator')
      filters = filters.map((f) => (f.op === '>=' ? { ...f, op: 'is', value: `${f.value}+` } : f))
    if (fault === 'normalized_values') {
      filters = filters.map((f) => {
        const n = Number(f.value)
        return { ...f, value: f.value && !Number.isNaN(n) ? n.toLocaleString('en-US') : f.value.toLowerCase() }
      })
      subject = ` ${subject} `
    }
    const commit = (): void => {
      store.update(target.id, {
        filters, subject, updatedBy: AGENT,
        engineFilters: fault === 'engine_divergence' ? filters.slice(1) : filters,
        ...(fault === 'unexpected_activation' ? { status: 'active' } : {}),
      })
    }
    if (fault !== 'slow_commit') return commit()
    const t = setTimeout(() => { timers.delete(t); commit() }, SLOW_COMMIT_MS)
    timers.add(t)
  }

  async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const { pathname } = new URL(req.url ?? '/', 'http://localhost')
    const send = (code: number, type: string, body: string, headers: Record<string, string> = {}): void => {
      res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', ...headers }).end(body)
    }
    const html = (body: string): void => send(200, 'text/html; charset=utf-8', body)
    const json = (code: number, body: unknown): void => send(code, 'application/json', JSON.stringify(body))
    const method = req.method ?? 'GET'

    // Read API: separate credential, no write routes at all.
    if (pathname === '/api/v1/campaigns') {
      if (req.headers.authorization !== `Bearer ${readToken}`) return json(401, { error: 'unauthorized' })
      if (method !== 'GET') return json(405, { error: 'read only' })
      if (fault === 'read_api_down' && creates > 0) return json(503, { error: 'unavailable' })
      return json(200, fault === 'stale_read' ? atBoot : snapshot())
    }

    // Launch API: refuses unless the caller names the revision it means to launch.
    const launching = /^\/api\/v1\/campaigns\/(\d+)\/activate$/.exec(pathname)
    if (launching) {
      if (req.headers.authorization !== `Bearer ${launchToken}`) return json(401, { error: 'unauthorized' })
      if (method !== 'POST') return json(405, { error: 'POST only' })
      const c = store.get(Number(launching[1]))
      if (!c) return json(404, { error: 'not found' })
      if (!req.headers['if-match']) return json(428, { error: 'If-Match with a revision is required' })
      if (req.headers['if-match'] !== `"${c.revision}"`) return json(412, { error: 'the campaign has changed' })
      store.update(c.id, { status: 'active', updatedBy: 'launcher@example.com' })
      return json(200, { ok: true })
    }

    if (pathname === '/login' && method === 'POST') {
      const sid = randomUUID()
      sessions.add(sid)
      return send(303, 'text/plain', '', { location: '/campaigns', 'set-cookie': `sid=${sid}; HttpOnly; SameSite=Strict; Path=/` })
    }
    const sid = /(?:^|;\s*)sid=([^;]+)/.exec(req.headers.cookie ?? '')?.[1]
    // Status 200 on purpose: many tools answer an expired session with a login page, not a 401.
    if (!sid || !sessions.has(sid)) return html(loginPage())

    if (pathname === '/' || pathname === '/campaigns') return html(listPage(store.all()))

    if (pathname === '/ui/campaigns' && method === 'POST') {
      const body = CreateBody.parse(JSON.parse(await readBody(req)))
      creates++
      const c = store.add({ ...body, status: 'draft', subject: '', filters: [], updatedBy: AGENT })
      if (fault === 'quota_eviction') store.remove(store.all()[0]!.id, AGENT)
      if (fault === 'coworker_edit') store.update(store.all()[1]!.id, { subject: 'Time to renew, early', updatedBy: 'dana@example.com' })
      if (fault === 'duplicate_on_retry' && creates === 1) return json(504, { error: 'timeout' })
      return json(201, { id: c.id })
    }

    const m = /^\/(ui\/)?campaigns\/(\d+)(\/activate|\/estimate)?$/.exec(pathname)
    const c = m && store.get(Number(m[2]))
    if (!m || !c) return send(404, 'text/plain', 'Not found')
    if (!m[1]) return html(editorPage(c))
    if (m[3] === '/estimate') return json(200, { count: audience(c.engineFilters).length })
    if (m[3] === '/activate' && method === 'POST') {
      store.update(c.id, { status: 'active', updatedBy: AGENT })
      return json(200, { ok: true })
    }
    if (method !== 'PUT') return send(405, 'text/plain', 'Method not allowed')
    const body = SaveBody.parse(JSON.parse(await readBody(req)))
    if (fault === 'session_expired' && ++saves === 1) {
      sessions.delete(sid)
      return html(loginPage())
    }
    save(c, body)
    return json(200, { ok: true })
  }

  const server: Server = createServer((req, res) => {
    route(req, res).catch((err: unknown) => {
      const bad = err instanceof z.ZodError || err instanceof SyntaxError
      if (!res.headersSent) res.writeHead(bad ? 400 : 500, { 'content-type': 'text/plain' })
      res.end(bad ? 'Bad request' : 'Server error')
    })
  })
  await new Promise<void>((ok, fail) => server.once('error', fail).listen(port, '127.0.0.1', ok))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    readToken,
    launchToken,
    store,
    close: () => {
      timers.forEach(clearTimeout)
      return new Promise((ok) => { server.close(() => ok()); server.closeAllConnections() })
    },
  }
}

async function readBody(req: IncomingMessage): Promise<string> {
  let body = ''
  for await (const chunk of req) {
    body += String(chunk)
    if (body.length > 100_000) throw new SyntaxError('body too large')
  }
  return body
}
