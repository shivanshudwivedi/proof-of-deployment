import type { Contract, Field, Filter } from '../contract.ts'
import { FIELD_NAMES, FIELDS } from '../contract.ts'
import { verify, type Decision } from '../gate/gate.ts'
import { audience } from '../platform/people.ts'
import { AGENT } from '../platform/server.ts'
import { apiView, seededStore, type Campaign, type Store } from '../platform/store.ts'
import { truth } from './oracle.ts'

/** Small seeded generator (mulberry32), so any case can be replayed from its number. */
function random(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
  }
}

const VALUES: Record<Field, readonly string[]> = {
  Industry: ['Maritime', 'Healthcare', 'Fintech', 'Logistics', 'Education'],
  Region: ['North America', 'Europe', 'Asia Pacific'],
  'Lifecycle stage': ['Lead', 'Opportunity', 'Customer'],
  '# Employees': ['40', '120', '400', '900', '1000', '1500', '4200', '12000'],
}
const COWORKER = 'dana@example.com'

interface World { store: Store; id: number; rnd: () => number }
type Change = (w: World) => void

const pick = <T>(rnd: () => number, xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!
const mine = (w: World): Campaign => w.store.get(w.id)!
const setFilters = (w: World, change: (fs: Filter[]) => Filter[]): void => {
  const filters = change(structuredClone(mine(w).filters))
  w.store.update(w.id, { filters, engineFilters: filters, updatedBy: AGENT })
}
const oneFilter = (w: World, change: (f: Filter) => Filter): void =>
  setFilters(w, (fs) => { const i = Math.floor(w.rnd() * fs.length); return fs.map((f, j) => (i === j ? change(f) : f)) })
const oneValue = (change: (value: string, w: World, f: Filter) => string): Change => (w) => oneFilter(w, (f) => ({ ...f, value: change(f.value, w, f) }))
const oneCopy = (change: (text: string, w: World) => string): Change => (w) => {
  const key = pick(w.rnd, ['name', 'subject'] as const)
  w.store.update(w.id, { [key]: change(mine(w)[key], w), updatedBy: AGENT })
}
const at = (w: World, s: string): number => Math.floor(w.rnd() * s.length)
const group = (v: string): string => (/^\d+$/.test(v) ? Number(v).toLocaleString('en-US') : v)

/** Things that can happen to a saved campaign. Whether one does harm is for the oracle to say. */
export const CHANGES: Record<string, Change> = {
  nothing: () => {},
  reorder_filters: (w) => setFilters(w, (fs) => fs.reverse()),
  change_letter_case: oneValue((v) => v.toUpperCase()),
  group_digits: oneValue(group),
  pad_with_spaces: oneValue((v) => ` ${v} `),
  decimal_zero: oneValue((v) => (/^\d+$/.test(v) ? `${v}.0` : v)),
  drop_filter: (w) => setFilters(w, (fs) => fs.slice(1)),
  add_filter: (w) => setFilters(w, (fs) => { const field = pick(w.rnd, FIELD_NAMES); return [...fs, { field, op: 'is', value: pick(w.rnd, VALUES[field]) }] }),
  change_operator: (w) => oneFilter(w, (f) => ({ ...f, op: pick(w.rnd, FIELDS[f.field] === 'number' ? ['>=', '<=', 'is', 'is not'] : ['is', 'is not', 'is not empty']) })),
  change_value: oneValue((_, w, f) => pick(w.rnd, VALUES[f.field])),
  typo_in_value: oneValue((v, w) => { const i = at(w, v); return v.slice(0, i) + v.slice(i + 1) }),
  double_a_space: oneValue((v) => v.replace(' ', '  ')),
  no_break_space: oneValue((v) => v.replace(' ', '\u00a0')),
  hidden_character: oneValue((v, w) => { const i = at(w, v); return `${v.slice(0, i)}\u200b${v.slice(i)}` }),
  lookalike_letter: oneValue((v) => v.replace(/[aeo]/, (c) => ({ a: 'а', e: 'е', o: 'о' })[c]!)),
  text_in_number: oneValue((v) => `${v}+`),
  misplaced_comma: oneValue((v) => (/^\d{3,}$/.test(v) ? `${v.slice(0, 2)},${v.slice(2)}` : v)),
  value_in_wrong_field: (w) => setFilters(w, (fs) => (fs.length > 1 ? [{ ...fs[0]!, value: fs[1]!.value }, ...fs.slice(1)] : fs)),
  engine_only: (w) => w.store.update(w.id, { engineFilters: mine(w).filters.slice(1), updatedBy: AGENT }),
  typo_in_copy: oneCopy((t, w) => { const i = at(w, t); return t.slice(0, i) + t.slice(i + 1) }),
  copy_letter_case: oneCopy((t) => t.toLowerCase()),
  copy_double_space: oneCopy((t) => t.replace(' ', '  ')),
  copy_cut_short: oneCopy((t) => t.slice(0, 12)),
  copy_hidden_character: oneCopy((t) => `${t.slice(0, 4)}\u200b${t.slice(4)}`),
  copy_padded: oneCopy((t) => ` ${t} `),
  goes_live: (w) => w.store.update(w.id, { status: 'active', updatedBy: AGENT }),
  second_copy: (w) => void w.store.add({ ...mine(w) }),
  never_created: (w) => w.store.remove(w.id, AGENT),
  agent_edits_another: (w) => w.store.update(w.store.all()[0]!.id, { subject: 'Changed', updatedBy: AGENT }),
  agent_deletes_another: (w) => w.store.remove(w.store.all()[0]!.id, AGENT),
  coworker_edits_another: (w) => w.store.update(w.store.all()[1]!.id, { subject: 'Changed', updatedBy: COWORKER }),
}

function randomContract(rnd: () => number): Contract {
  for (;;) {
    const fields = FIELD_NAMES.filter(() => rnd() < 0.7)
    const filters = fields.map((field): Filter => ({ field, op: pick(rnd, FIELDS[field] === 'number' ? ['>=', '<=', 'is'] : ['is', 'is', 'is not']), value: pick(rnd, VALUES[field]) }))
    const n = audience(filters).length
    if (!filters.length || !n) continue
    return { ref: 'fuzz-1', name: 'Autumn port calls', subject: 'Fewer empty miles this quarter', status: 'draft', filters, audience: { min: Math.floor(n * rnd()), max: Math.ceil(n * (1 + 4 * rnd())) } }
  }
}

export interface FuzzCase { seed: number; changes: string[]; correct: boolean; problems: string[]; decision: Decision; contract: Contract; saved: Campaign | undefined }

/** Builds a correct campaign, applies one or two random changes, and asks both the gate and the oracle. */
export async function fuzzCase(seed: number): Promise<FuzzCase> {
  const rnd = random(seed)
  const contract = randomContract(rnd)
  const store = seededStore()
  const initial = structuredClone(store.all())
  const before = { asOf: 0, campaigns: store.all().map(apiView) }
  const { status, name, subject, filters, ref } = contract
  const w: World = { store, rnd, id: store.add({ ref, name, subject, status, filters, updatedBy: AGENT }).id }
  const changes = Array.from({ length: rnd() < 0.25 ? 2 : 1 }, () => pick(rnd, Object.keys(CHANGES)))
  for (const c of changes) if (store.get(w.id)) CHANGES[c]!(w)

  const receipt = await verify({
    contract, before, finishedAt: 1, agentIdentity: AGENT, deadlineMs: 0,
    readers: {
      api: async () => ({ asOf: 2, campaigns: store.all().map(apiView) }),
      screen: async () => {
        const all = store.all().filter((c) => c.ref === ref)
        const c = all.at(-1)
        return c && { matches: all.length, name: c.name, status: c.status, subject: c.subject, filters: c.engineFilters, shot: '' }
      },
    },
  })
  const { ok, problems } = truth(store, contract, initial)
  return { seed, changes, correct: ok, problems, decision: receipt.decision, contract, saved: store.get(w.id) }
}

export interface FuzzResult {
  cases: number
  wrong: number
  /** Wrong campaigns the gate let through. Must be empty. */
  escaped: FuzzCase[]
  right: number
  /** Correct today, but refused. */
  refused: FuzzCase[]
}
export async function fuzz(cases: number, firstSeed = 1): Promise<FuzzResult> {
  const r: FuzzResult = { cases, wrong: 0, escaped: [], right: 0, refused: [] }
  for (let i = 0; i < cases; i++) {
    const c = await fuzzCase(firstSeed + i)
    r[c.correct ? 'right' : 'wrong']++
    if (!c.correct && c.decision === 'release') r.escaped.push(c)
    if (c.correct && c.decision !== 'release') r.refused.push(c)
  }
  return r
}
