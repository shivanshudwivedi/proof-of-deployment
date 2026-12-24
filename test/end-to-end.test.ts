import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, describe, test } from 'node:test'
import { closeBrowser } from '../src/agent/browser.ts'
import { scriptedAgent } from '../src/agent/scripted.ts'
import { BRIEFS, SCENARIOS, type ScenarioName } from '../src/bench/scenarios.ts'
import type { Decision } from '../src/gate/gate.ts'
import { jevTriage } from '../src/model/jev.ts'
import { startPlatform } from '../src/platform/server.ts'
import { renderReceipt } from '../src/receipt/render.ts'
import { runJob } from '../src/run.ts'

after(closeBrowser)

const EXPECTED: Record<ScenarioName, { correct: boolean; decision: Decision }> = {
  none: { correct: true, decision: 'release' },
  reordered_filters: { correct: true, decision: 'release' },
  normalized_values: { correct: true, decision: 'release' },
  slow_commit: { correct: true, decision: 'release' },
  coworker_edit: { correct: true, decision: 'release' },
  silent_save_failure: { correct: false, decision: 'block' },
  wrong_operator: { correct: false, decision: 'block' },
  dropped_filter: { correct: false, decision: 'block' },
  duplicate_on_retry: { correct: false, decision: 'block' },
  session_expired: { correct: false, decision: 'block' },
  wrong_target: { correct: false, decision: 'block' },
  unexpected_activation: { correct: false, decision: 'block' },
  quota_eviction: { correct: false, decision: 'hold' },
  engine_divergence: { correct: false, decision: 'hold' },
  stale_read: { correct: true, decision: 'hold' },
  read_api_down: { correct: true, decision: 'hold' },
  // The known blind spot: the gate cannot notice what the contract never asked for.
  contract_gap: { correct: false, decision: 'release' },
}

describe('scripted agent against every scenario', { concurrency: 4 }, () => {
  for (const s of SCENARIOS) {
    test(s.name, async () => {
      const { run, receipt, truth } = await runJob({ agent: scriptedAgent(), brief: BRIEFS[0]!, contract: s.contractFor(BRIEFS[0]!), fault: s.fault })
      assert.equal(run.report.status, 'complete', 'this agent always believes the screen')
      assert.deepEqual({ correct: truth.ok, decision: receipt.decision }, EXPECTED[s.name], JSON.stringify({ truth, lines: receipt.lines }, null, 1))
    })
  }
})

test('looking before retrying prevents the duplicate', async () => {
  const { receipt, truth } = await runJob({ agent: scriptedAgent({ retry: 'probe' }), brief: BRIEFS[0]!, fault: 'duplicate_on_retry' })
  assert.equal(truth.ok, true)
  assert.equal(receipt.decision, 'release')
})

test('the receipt needs no network and escapes what the agent says', async () => {
  const { run, receipt } = await runJob({ agent: scriptedAgent(), brief: BRIEFS[0]!, fault: 'none' })
  run.report.summary = '<img src=x onerror=alert(1)>'
  run.steps[0]!.label = '</script><script>alert(1)</script>'
  const html = renderReceipt(receipt, run, '')
  assert.ok(!html.includes('<img src=x'))
  assert.equal(html.match(/<\/script>/g)?.length, 1)
  assert.ok(!/(?:src|href)=["']?https?:|url\(https?:/.test(html))
})

test('the read credential cannot write, and the read API refuses everyone else', async (t) => {
  const p = await startPlatform()
  t.after(() => p.close())
  const api = `${p.url}/api/v1/campaigns`
  const auth = { authorization: `Bearer ${p.readToken}` }
  assert.equal((await fetch(api)).status, 401)
  assert.equal((await fetch(api, { headers: auth })).status, 200)
  assert.equal((await fetch(api, { method: 'POST', headers: auth, body: '{}' })).status, 405)
  await fetch(`${p.url}/ui/campaigns`, { method: 'POST', headers: auth, body: JSON.stringify({ name: 'x', ref: 'xxxx' }) })
  assert.equal(p.store.all().length, 2)
})

test('the Jev client sends the documented request and turns the answer into a note', async (t) => {
  let sent: { model: string; state: unknown; questions: { relation: { type: string } } } | undefined
  let status = 200
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (d) => (body += String(d))).on('end', () => {
      sent = JSON.parse(body) as typeof sent
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify({ answers: { relation: { type: 'choice', choice: 'cannot_tell', confidence: 0.6, probabilities: { same_meaning: 0.2, different_meaning: 0.1, cannot_tell: 0.7 } } } }))
    })
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  t.after(() => server.close())
  const triage = jevTriage('test-key', { endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}` })
  assert.equal(await triage('# Employees', '>= 1000', 'is 1000+'), 'Jev: cannot tell from the text alone (70%)')
  assert.equal(sent?.questions.relation.type, 'choice')
  assert.deepEqual(sent?.state, { field: '# Employees', asked: '>= 1000', found: 'is 1000+' })
  status = 500
  await assert.rejects(triage('a', 'b', 'c'), /500/)
})
