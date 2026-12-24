import { z } from 'zod'
import { FIELD_NAMES, OPS, StatusValue, showFilter, type Contract, type Field } from '../contract.ts'
import { compareFilter, sameCopy } from '../gate/compare.ts'
import { ask } from '../model/claude-cli.ts'

const quote = z.string().describe('The exact words from the brief, copied character for character. As short as possible while still complete.')
/** One thing the brief asks for, in the brief's own words and in the contract's terms. */
export const RequirementSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('filter'), quote, field: z.enum(FIELD_NAMES as [Field, ...Field[]]), op: z.enum(OPS), value: z.string() }),
  z.object({ kind: z.enum(['name', 'subject']), quote, value: z.string() }),
  z.object({ kind: z.literal('status'), quote, value: StatusValue }),
  z.object({ kind: z.literal('audience'), quote, min: z.number().int().nullable(), max: z.number().int().nullable() })
    .describe('How many people the filters should match. A request to stop or speak up outside a range counts.'),
  z.object({ kind: z.literal('other'), quote }).describe('Anything the tool cannot hold.'),
])
export type Requirement = z.infer<typeof RequirementSchema>

export type Verdict =
  | 'covered'
  /** The brief asks for it and the contract does not mention it. */
  | 'missing'
  /** Both mention it and they disagree. */
  | 'different'
  /** No contract line can express it, so the gate will never check it. */
  | 'uncheckable'
  /** In the contract, and the brief never asked for it. */
  | 'unasked'
export interface Finding { verdict: Verdict; quote?: string; brief?: string; contract?: string }
export interface Preflight { brief: string; findings: Finding[]; clear: boolean; costUsd: number }

const SYSTEM = `You read a marketing brief and list every requirement in it, so that someone can check nothing was forgotten.
The campaign tool can hold: a name, an email subject line, a status (draft or active), one audience filter per field, and an expected audience size.
Filter fields: Industry (Maritime, Healthcare, Fintech, Logistics, Education); # Employees (a number); Region (North America, Europe, Asia Pacific); Lifecycle stage (Lead, Opportunity, Customer).
Rules:
- One entry per requirement. Include anything the person wants done, avoided or held back, however casually it is put.
- Excluding people is a filter with "is not". "At least" is ">=", "at most" is "<=". Write numbers as plain digits.
- Use kind "other" for a requirement the tool cannot hold, such as a send time, a tone of voice or a person to notify.
- Leave out background and reasons that ask for nothing.
- Never add a requirement the brief does not state.`

/** The model sees the brief only. It is never shown the contract, so it cannot talk itself into agreeing with it. */
export async function readBrief(model: string, brief: string): Promise<{ requirements: Requirement[]; costUsd: number }> {
  const { value, costUsd } = await ask(z.object({ requirements: z.array(RequirementSchema) }), { model, system: SYSTEM, text: `BRIEF\n${brief}` })
  return { requirements: value.requirements, costUsd }
}

const range = (min: number | null, max: number | null): string =>
  min !== null && max !== null ? `${min} to ${max}` : min !== null ? `at least ${min}` : max !== null ? `at most ${max}` : 'an unstated number of'

/** Plain code compares the two, with the same rules the gate uses later. */
export function compareWithContract(brief: string, requirements: readonly Requirement[], c: Contract): Omit<Preflight, 'costUsd'> {
  const findings: Finding[] = []
  const asked = new Set<string>()
  for (const r of requirements) {
    const words = locate(brief, r.quote) ? r.quote : `(not a direct quote) ${r.quote}`
    const add = (verdict: Verdict, inBrief?: string, inContract?: string): void =>
      void findings.push({ verdict, quote: words, ...(inBrief ? { brief: inBrief } : {}), ...(inContract ? { contract: inContract } : {}) })
    asked.add(r.kind === 'filter' ? r.field : r.kind)

    if (r.kind === 'filter') {
      const mine = c.filters.find((f) => f.field === r.field)
      const wanted = `${r.field} ${showFilter(r)}`
      if (!mine) add('missing', wanted)
      else add(compareFilter(r, [mine]).ok ? 'covered' : 'different', wanted, `${mine.field} ${showFilter(mine)}`)
    } else if (r.kind === 'audience') {
      const ok = (r.min === null || c.audience.min >= r.min) && (r.max === null || c.audience.max <= r.max)
      add(ok ? 'covered' : 'different', `${range(r.min, r.max)} people`, `${range(c.audience.min, c.audience.max)} people`)
    } else if (r.kind === 'other') add('uncheckable')
    else add(sameCopy(r.value, c[r.kind]) ? 'covered' : 'different', `${r.kind} "${r.value}"`, `${r.kind} "${c[r.kind]}"`)
  }
  // The other direction: whatever the contract says that nobody was heard asking for.
  const unasked = (key: string, contract: string): void => void (asked.has(key) || findings.push({ verdict: 'unasked', contract }))
  for (const f of c.filters) unasked(f.field, `${f.field} ${showFilter(f)}`)
  unasked('audience', `${range(c.audience.min, c.audience.max)} people`)
  unasked('subject', `subject "${c.subject}"`)
  // An unmentioned name is housekeeping, and an unmentioned draft is the safe choice. Going live unasked is not.
  if (c.status === 'active') unasked('status', 'status active')
  return { brief, findings, clear: findings.every((f) => f.verdict === 'covered' || f.verdict === 'uncheckable') }
}

/** Where a quote sits in the brief, or undefined. A model can invent a quote, so code checks. */
export function locate(brief: string, quote: string): [number, number] | undefined {
  const words = quote.trim().split(/\s+/).filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const m = words.length ? new RegExp(words.join('\\s+'), 'i').exec(brief) : null
  return m ? [m.index, m.index + m[0].length] : undefined
}

export async function preflight(model: string, brief: string, contract: Contract): Promise<Preflight> {
  const { requirements, costUsd } = await readBrief(model, brief)
  return { ...compareWithContract(brief, requirements, contract), costUsd }
}
