import type { Contract, Filter } from '../contract.ts'
import { compareWithContract, readBrief, type Requirement } from '../preflight/preflight.ts'
import type { BRIEF_TEXTS } from './briefs.ts'
import { BRIEFS } from './scenarios.ts'

/** Every way of getting one line of a contract wrong. Each has a name and the result. */
export function brokenContracts(c: Contract): { name: string; contract: Contract }[] {
  const swap = (f: Filter, patch: Partial<Filter>): Contract => ({ ...c, filters: c.filters.map((x) => (x === f ? { ...x, ...patch } : x)) })
  return [
    ...c.filters.flatMap((f) => [
      { name: `forgot ${f.field}`, contract: { ...c, filters: c.filters.filter((x) => x !== f) } },
      { name: `wrong operator on ${f.field}`, contract: swap(f, { op: ({ is: 'is not', 'is not': 'is', '>=': '<=', '<=': '>=', 'is not empty': 'is' } as const)[f.op] }) },
      { name: `wrong value for ${f.field}`, contract: swap(f, { value: f.field === '# Employees' ? f.value.slice(0, -1) : f.field === 'Lifecycle stage' ? 'Lead' : 'Logistics' }) },
    ]),
    { name: 'wrong subject', contract: { ...c, subject: c.subject.slice(0, -1) } },
    { name: 'wrong name', contract: { ...c, name: `${c.name} 2` } },
    { name: 'active instead of draft', contract: { ...c, status: 'active' } },
    { name: 'audience range too wide', contract: { ...c, audience: { ...c.audience, max: c.audience.max * 10 } } },
  ]
}

export interface PreflightRow {
  brief: string
  wording: number
  repeat: number
  requirements: Requirement[]
  /** The good contract was questioned, and why. */
  falseAlarms: string[]
  broken: number
  missed: string[]
  uncheckableFound: boolean
  costUsd: number
  ms: number
}

/** The model reads each brief once; that one reading is then compared with every contract. */
export async function preflightBench(texts: typeof BRIEF_TEXTS, model: string, repeats: number, concurrency: number, onRow: () => void = () => {}): Promise<PreflightRow[]> {
  const jobs = BRIEFS.flatMap((c) => texts[c.ref]!.flatMap((b, wording) => Array.from({ length: repeats }, (_, repeat) => ({ c, b, wording, repeat }))))
  const rows: PreflightRow[] = new Array(jobs.length)
  let next = 0
  const worker = async (): Promise<void> => {
    for (let i = next++; i < jobs.length; i = next++) {
      const { c, b, wording, repeat } = jobs[i]!
      const started = Date.now()
      const { requirements, costUsd } = await readBrief(model, b.text)
      const ms = Date.now() - started
      const good = compareWithContract(b.text, requirements, c)
      const broken = brokenContracts(c)
      rows[i] = {
        brief: c.ref, wording: wording + 1, repeat: repeat + 1, requirements, costUsd, ms,
        falseAlarms: good.findings.filter((f) => f.verdict !== 'covered' && f.verdict !== 'uncheckable').map((f) => `${f.verdict}: ${f.quote ?? f.contract}`),
        broken: broken.length,
        missed: broken.filter((x) => compareWithContract(b.text, requirements, x.contract).clear).map((x) => x.name),
        uncheckableFound: good.findings.some((f) => f.verdict === 'uncheckable' && b.uncheckable.some((w) => f.quote?.includes(w))),
      }
      onRow()
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker))
  return rows
}
