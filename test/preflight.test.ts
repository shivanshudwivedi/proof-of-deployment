import assert from 'node:assert/strict'
import { test } from 'node:test'
import { brokenContracts } from '../src/bench/preflight-bench.ts'
import { BRIEFS } from '../src/bench/scenarios.ts'
import { RequirementSchema, compareWithContract, locate, type Requirement } from '../src/preflight/preflight.ts'

const contract = BRIEFS[0]!
const brief = 'Maritime firms in North America with 1,000 staff or more, no customers. Name Q1 maritime outreach, subject Fewer empty miles this quarter. 10 to 60 people. Draft. Send it Tuesday.'
const reading: Requirement[] = [
  { quote: 'Maritime firms', kind: 'filter', field: 'Industry', op: 'is', value: 'maritime' },
  { quote: 'North America', kind: 'filter', field: 'Region', op: 'is', value: 'North America' },
  { quote: '1,000 staff or more', kind: 'filter', field: '# Employees', op: '>=', value: '1,000' },
  { quote: 'no customers', kind: 'filter', field: 'Lifecycle stage', op: 'is not', value: 'Customer' },
  { quote: 'Q1 maritime outreach', kind: 'name', value: 'Q1 maritime outreach' },
  { quote: 'Fewer empty miles this quarter', kind: 'subject', value: 'Fewer empty miles this quarter' },
  { quote: '10 to 60 people', kind: 'audience', min: 10, max: 60 },
  { quote: 'Draft', kind: 'status', value: 'draft' },
  { quote: 'Send it Tuesday', kind: 'other' },
]
const verdicts = (r: Requirement[], c = contract) => compareWithContract(brief, r, c).findings.map((f) => f.verdict)

test('a complete contract is clear, and says what nobody will check', () => {
  const p = compareWithContract(brief, reading, contract)
  assert.equal(p.clear, true)
  assert.deepEqual(p.findings.filter((f) => f.verdict !== 'covered').map((f) => [f.verdict, f.quote]), [['uncheckable', 'Send it Tuesday']])
})

test('every single-line mistake in a contract is caught', () => {
  for (const b of brokenContracts(contract)) assert.equal(compareWithContract(brief, reading, b.contract).clear, false, b.name)
})

test('a filter the brief never asked for is questioned', () => {
  assert.ok(verdicts(reading.filter((r) => !(r.kind === 'filter' && r.field === 'Region'))).includes('unasked'))
})

test('one-sided audience limits are understood', () => {
  assert.deepEqual(verdicts([{ quote: 'x', kind: 'audience', min: null, max: 60 }])[0], 'covered')
  assert.deepEqual(verdicts([{ quote: 'x', kind: 'audience', min: null, max: 50 }])[0], 'different')
})

test('a quote the brief does not contain is marked as such', () => {
  assert.match(compareWithContract(brief, [{ quote: 'only on weekdays', kind: 'other' }], contract).findings[0]!.quote!, /^\(not a direct quote\)/)
  assert.deepEqual(locate('Send  it\nTuesday (9am).', 'send it tuesday (9am)'), [0, 22])
  assert.equal(locate(brief, ''), undefined)
})

test('a contract line nobody was heard asking for is questioned, not assumed', () => {
  const without = (kind: string) => compareWithContract(brief, reading.filter((r) => r.kind !== kind), contract)
  assert.equal(without('audience').clear, false)
  assert.equal(without('subject').clear, false)
  assert.equal(without('status').clear, true, 'a draft is the safe default')
  assert.equal(compareWithContract(brief, reading.filter((r) => r.kind !== 'status'), { ...contract, status: 'active' }).clear, false)
})

test('the answer format has no place for a misfiled number', () => {
  assert.equal(RequirementSchema.safeParse({ kind: 'filter', quote: '4k+', field: '# Employees', op: '>=', min: 4000 }).success, false)
})
