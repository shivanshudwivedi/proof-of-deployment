import { digest, showFilter, type Contract, type Filter } from '../contract.ts'
import { compareFilter, extraFilters, reveal, sameCopy, type Check } from './compare.ts'
import type { ApiCampaign, ApiSnapshot, Readers, ScreenView } from './readers.ts'

export type Verdict = 'VERIFIED' | 'MISMATCH' | 'UNPROVEN'
/** release: every line verified. block: something is wrong. hold: nothing is known to be wrong, but it is not proven. */
export type Decision = 'release' | 'block' | 'hold'

export interface Line {
  key: string
  label: string
  asked: string
  found: string
  verdict: Verdict
  why?: string
  /** A model's opinion for the reviewer. It never changes `verdict`. */
  note?: string
}
export interface Receipt {
  decision: Decision
  lines: Line[]
  contract: Contract
  contractDigest: string
  /** The exact campaign and revision that was checked. */
  target?: { id: number; revision: number }
  /** Digest of everything the gate read, so the receipt can be matched to stored evidence. */
  evidenceDigest: string
  readAt: string
  ms: number
  reads: number
  screenShot?: string
}

/** An optional second opinion on mismatched filters. */
export type Triage = (field: string, asked: string, found: string) => Promise<string>

export interface GateInput {
  contract: Contract
  readers: Readers
  /** The read API's answer from before the agent started. */
  before: ApiSnapshot | undefined
  /** When the agent stopped acting. */
  finishedAt: number
  /** The identity the agent works under, used to attribute changes to other campaigns. */
  agentIdentity: string
  deadlineMs?: number
  pollMs?: number
  triage?: Triage
}

interface LineSpec {
  key: string
  label: string
  asked: string
  api: (target: ApiCampaign, all: ApiCampaign[]) => Check
  /** Something no channel can settle, whatever the values say. */
  unknown?: (all: ApiCampaign[]) => Pick<Line, 'found' | 'why'> | undefined
  /** Missing when the screen does not show this. */
  screen?: (view: ScreenView) => Check
}

const text = (asked: string, found: string): Check =>
  sameCopy(asked, found) ? { ok: true, found } : { ok: false, found: reveal(found.trim(), asked) || 'empty', why: 'The text is different.' }
const count = (n: number): Check =>
  n === 1 ? { ok: true, found: '1' } : { ok: false, found: String(n), why: 'More than one campaign carries this reference. A retry probably ran twice.' }

function specs(c: Contract, before: ApiSnapshot | undefined, agentIdentity: string): LineSpec[] {
  const filterLine = (f: Filter): LineSpec => ({
    key: `filter:${f.field}`, label: f.field, asked: showFilter(f),
    api: (t) => compareFilter(f, t.filters), screen: (v) => compareFilter(f, v.filters),
  })
  return [
    { key: 'exists', label: 'Campaigns with this reference', asked: '1',
      api: (_, all) => count(all.filter((x) => x.ref === c.ref).length), screen: (v) => count(v.matches) },
    { key: 'name', label: 'Name', asked: c.name, api: (t) => text(c.name, t.name), screen: (v) => text(c.name, v.name) },
    ...c.filters.map(filterLine),
    { key: 'extra', label: 'Other filters', asked: 'none', api: (t) => extraFilters(c.filters, t.filters), screen: (v) => extraFilters(c.filters, v.filters) },
    { key: 'subject', label: 'Subject line', asked: c.subject, api: (t) => text(c.subject, t.subject), screen: (v) => text(c.subject, v.subject) },
    { key: 'status', label: 'Status', asked: c.status, api: (t) => status(c, t.status), screen: (v) => status(c, v.status) },
    { key: 'audience', label: 'People reached', asked: `${c.audience.min} to ${c.audience.max}`,
      api: (t) => {
        const ok = t.audienceCount >= c.audience.min && t.audienceCount <= c.audience.max
        return ok ? { ok, found: String(t.audienceCount) } : { ok, found: String(t.audienceCount), why: 'Outside the approved range.' }
      } },
    { key: 'collateral', label: 'Changes to other campaigns', asked: 'none', api: (_, all) => collateral(c.ref, before, all, agentIdentity), unknown: (all) => missing(before, all) },
  ]
}

const status = (c: Contract, found: string): Check =>
  found === c.status ? { ok: true, found } : { ok: false, found, why: found === 'active' ? 'It is live, and only a draft was approved.' : 'The status is different.' }

function collateral(ref: string, before: ApiSnapshot | undefined, now: ApiCampaign[], agent: string): Check {
  const old = new Map(before?.campaigns.map((x) => [x.id, digest(x)]))
  const touched = now.filter((x) => x.ref !== ref && x.updatedBy === agent && old.get(x.id) !== digest(x)).map((x) => x.name)
  return touched.length ? { ok: false, found: touched.join(', '), why: 'The agent changed something outside this job.' } : { ok: true, found: 'none' }
}

/** The API does not say who deleted something, so a missing campaign is a question for a person, not a verdict. */
function missing(before: ApiSnapshot | undefined, now: ApiCampaign[]): Pick<Line, 'found' | 'why'> | undefined {
  if (!before) return { found: 'not known', why: 'No reading was taken before the run.' }
  const gone = before.campaigns.filter((x) => !now.some((y) => y.id === x.id)).map((x) => x.name)
  return gone.length ? { found: `${gone.join(', ')} deleted`, why: 'It was there before the run. The API does not say who deleted it.' } : undefined
}

/**
 * Reads the destination through two channels the agent did not use, and compares every line of
 * the contract. The agent's own report is not an input: there is no parameter for it.
 */
export async function verify(input: GateInput): Promise<Receipt> {
  const { contract, readers, before, finishedAt, deadlineMs = 2_500, pollMs = 150 } = input
  const started = Date.now()
  const all = specs(contract, before, input.agentIdentity)

  // Saves can take a moment to appear, so keep reading until it matches or time runs out.
  let api: ApiSnapshot | undefined
  let apiProblem = ''
  let reads = 0
  for (;;) {
    reads++
    try {
      const got = await readers.api()
      if (got.asOf < finishedAt) apiProblem = 'The read API is serving data from before the agent finished.'
      else {
        api = got
        apiProblem = ''
        const target = newest(got, contract.ref)
        if (target && all.every((s) => s.api(target, got.campaigns).ok)) break
      }
    } catch (err) {
      apiProblem = `The read API could not be reached: ${message(err)}.`
    }
    if (Date.now() - started + pollMs > deadlineMs) break
    await new Promise((r) => setTimeout(r, pollMs))
  }

  let screen: ScreenView | undefined
  let screenProblem = ''
  try {
    screen = await readers.screen(contract.ref)
    if (!screen) screenProblem = 'The campaign is not in the list on screen.'
  } catch (err) {
    screenProblem = `The screen could not be read: ${message(err)}.`
  }

  const target = api && newest(api, contract.ref)
  const lines = all.map((s): Line => {
    const base = { key: s.key, label: s.label, asked: s.asked }
    if (!api) return { ...base, found: 'not known', verdict: 'UNPROVEN', why: apiProblem }
    if (!target) {
      return s.key === 'exists'
        ? { ...base, found: '0', verdict: 'MISMATCH', why: 'No campaign carries this reference.' }
        : { ...base, found: 'not known', verdict: 'UNPROVEN', why: 'There is no campaign to check.' }
    }
    const a = s.api(target, api.campaigns)
    const unknown = a.ok && s.unknown?.(api.campaigns)
    if (unknown) return { ...base, ...unknown, verdict: 'UNPROVEN' }
    if (!s.screen) return { ...base, ...result(a) }
    if (!screen) return a.ok ? { ...base, found: a.found, verdict: 'UNPROVEN', why: screenProblem } : { ...base, ...result(a) }
    const v = s.screen(screen)
    if (a.ok !== v.ok) return { ...base, found: `API: ${a.found}. Screen: ${v.found}`, verdict: 'UNPROVEN', why: 'The API and the screen disagree, so neither is trusted.' }
    return { ...base, ...result(a) }
  })

  if (input.triage) {
    await Promise.all(lines.filter((l) => l.verdict === 'MISMATCH' && l.key.startsWith('filter:')).map(async (l) => {
      l.note = await input.triage!(l.label, l.asked, l.found).catch(() => 'No second opinion: the model could not be reached.')
    }))
  }

  const { shot, ...screenData } = screen ?? { shot: undefined }
  return {
    decision: lines.some((l) => l.verdict === 'MISMATCH') ? 'block' : lines.every((l) => l.verdict === 'VERIFIED') ? 'release' : 'hold',
    lines, contract, contractDigest: digest(contract), ...(target ? { target: { id: target.id, revision: target.revision } } : {}), evidenceDigest: digest({ before, api, screen: screenData }),
    readAt: new Date().toISOString(), ms: Date.now() - started, reads, ...(shot ? { screenShot: shot } : {}),
  }
}

const newest = (s: ApiSnapshot, ref: string): ApiCampaign | undefined => s.campaigns.filter((x) => x.ref === ref).at(-1)
const result = (c: Check): Pick<Line, 'found' | 'verdict' | 'why'> =>
  ({ found: c.found, verdict: c.ok ? 'VERIFIED' : 'MISMATCH', ...(c.why ? { why: c.why } : {}) })
const message = (e: unknown): string => (e instanceof Error ? e.message.split('\n')[0]! : String(e))
