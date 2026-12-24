import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BRIEFS } from '../src/bench/scenarios.ts'
import { verify, type GateInput } from '../src/gate/gate.ts'
import type { ApiCampaign, ApiSnapshot, ScreenView } from '../src/gate/readers.ts'

const contract = BRIEFS[0]!
const good: ApiCampaign = { id: 9, revision: 2, ref: contract.ref, name: contract.name, status: 'draft', subject: contract.subject, filters: contract.filters, audienceCount: 24, updatedBy: 'agent' }
const other: ApiCampaign = { ...good, id: 1, ref: 'other', name: 'Other', updatedBy: 'dana' }
const view = (c: ApiCampaign, matches = 1): ScreenView => ({ matches, name: c.name, status: c.status, subject: c.subject, filters: c.filters, shot: '' })
const snap = (...campaigns: ApiCampaign[]): ApiSnapshot => ({ asOf: Date.now(), campaigns })

const run = (o: { api?: () => ApiSnapshot; screen?: () => ScreenView | undefined } & Partial<GateInput> = {}) => {
  const { api = () => snap(other, good), screen = () => view(good), ...rest } = o
  return verify({
    contract, before: snap(other), finishedAt: Date.now() - 1, agentIdentity: 'agent', deadlineMs: 60, pollMs: 10,
    readers: { api: async () => api(), screen: async () => screen() }, ...rest,
  })
}
const line = (r: Awaited<ReturnType<typeof run>>, key: string) => r.lines.find((l) => l.key === key)!

test('releases when both channels match', async () => {
  const r = await run()
  assert.equal(r.decision, 'release')
  assert.equal(r.reads, 1)
})

test('holds when the read API is down, and says why', async () => {
  const r = await run({ api: () => { throw new Error('boom') } })
  assert.equal(r.decision, 'hold')
  assert.match(line(r, 'name').why!, /boom/)
})

test('holds on data from before the agent finished', async () => {
  const r = await run({ api: () => ({ ...snap(other, good), asOf: 0 }) })
  assert.equal(r.decision, 'hold')
  assert.match(line(r, 'name').why!, /before the agent finished/)
})

test('holds when the screen cannot be read, even though the API matches', async () => {
  assert.equal((await run({ screen: () => { throw new Error('login failed') } })).decision, 'hold')
  assert.equal((await run({ screen: () => undefined })).decision, 'hold')
})

test('holds when the API and the screen disagree', async () => {
  const r = await run({ screen: () => view({ ...good, subject: 'Something else' }) })
  assert.equal(r.decision, 'hold')
  assert.equal(line(r, 'subject').verdict, 'UNPROVEN')
})

test('blocks when the campaign does not exist, or exists twice', async () => {
  assert.equal((await run({ api: () => snap(other), screen: () => undefined })).decision, 'block')
  const twice = await run({ api: () => snap(good, { ...good, id: 10 }), screen: () => view(good, 2) })
  assert.equal(line(twice, 'exists').verdict, 'MISMATCH')
})

test('a wrong line still blocks when the screen is unavailable', async () => {
  const r = await run({ api: () => snap(other, { ...good, status: 'active' }), screen: () => { throw new Error('x') } })
  assert.equal(r.decision, 'block')
})

test('blames the agent only for its own changes elsewhere', async () => {
  const mine = await run({ api: () => snap({ ...other, subject: 'x', updatedBy: 'agent' }, good) })
  assert.equal(line(mine, 'collateral').verdict, 'MISMATCH')
  const coworker = await run({ api: () => snap({ ...other, subject: 'x' }, good) })
  assert.equal(coworker.decision, 'release')
})

test('a campaign that disappeared is held, because the API does not say who deleted it', async () => {
  const r = await run({ api: () => snap(good) })
  assert.equal(r.decision, 'hold')
  assert.equal(line(r, 'collateral').found, 'Other deleted')
})

test('hidden differences are spelled out', async () => {
  const sneaky = { ...good, subject: contract.subject.replace(' ', '  ').replace('miles', 'mi\u200bles') }
  const r = await run({ api: () => snap(other, sneaky), screen: () => view(sneaky) })
  assert.equal(line(r, 'subject').found, 'Fewer··empty mi[U+200B]les this quarter')
})

test('cannot vouch for other campaigns without a reading from before the run', async () => {
  assert.equal(line(await run({ before: undefined }), 'collateral').verdict, 'UNPROVEN')
})

test('waits for a slow save', async () => {
  let n = 0
  const r = await run({ api: () => (++n < 4 ? snap(other, { ...good, filters: [] }) : snap(other, good)), deadlineMs: 500 })
  assert.equal(r.decision, 'release')
  assert.equal(r.reads, 4)
})

test('a model note never changes the verdict, and a failing model does not break the gate', async () => {
  const wrong = { ...good, filters: good.filters.map((f) => (f.op === '>=' ? { ...f, op: 'is' as const, value: '1000+' } : f)) }
  const o = { api: () => snap(other, wrong), screen: () => view(wrong) }
  const noted = await run({ ...o, triage: async () => 'same meaning, 100%' })
  assert.equal(noted.decision, 'block')
  assert.equal(line(noted, 'filter:# Employees').note, 'same meaning, 100%')
  const failed = await run({ ...o, triage: async () => { throw new Error('down') } })
  assert.equal(failed.decision, 'block')
  assert.match(line(failed, 'filter:# Employees').note!, /could not be reached/)
})
