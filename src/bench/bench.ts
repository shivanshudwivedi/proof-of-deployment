import { modelAgent } from '../agent/model.ts'
import { scriptedAgent } from '../agent/scripted.ts'
import { judge } from '../model/judge.ts'
import { runJob } from '../run.ts'
import type { Decision } from '../gate/gate.ts'
import { BRIEFS, SCENARIOS, type ScenarioName } from './scenarios.ts'

export const CHECKERS = ['self_report', 'judge_own_screen', 'judge_fresh_screen', 'gate'] as const
export type Checker = (typeof CHECKERS)[number]
export interface Call { decision: Decision; ms: number; costUsd: number }
export interface Row {
  scenario: ScenarioName
  brief: string
  agent: string
  /** The oracle's answer. */
  correct: boolean
  problems: string[]
  calls: Partial<Record<Checker, Call>>
  agentCostUsd: number
  agentSummary: string
  error?: string
}
export interface BenchOptions { agent: 'scripted' | 'model'; agentModel: string; judgeModel?: string; concurrency: number }

export async function bench(o: BenchOptions, onRow: (row: Row) => void = () => {}): Promise<Row[]> {
  const jobs = SCENARIOS.flatMap((s) => BRIEFS.map((brief) => ({ s, brief })))
  const rows: Row[] = new Array(jobs.length)
  let next = 0
  const agent = o.agent === 'model' ? modelAgent(o.agentModel) : scriptedAgent()

  async function worker(): Promise<void> {
    for (let i = next++; i < jobs.length; i = next++) {
      const { s, brief } = jobs[i]!
      const row: Row = { scenario: s.name, brief: brief.ref, agent: o.agent === 'model' ? o.agentModel : 'scripted', correct: false, problems: [], calls: {}, agentCostUsd: 0, agentSummary: '' }
      try {
        const { run, receipt, truth } = await runJob({ agent, brief, contract: s.contractFor(brief), fault: s.fault })
        row.correct = truth.ok
        row.problems = truth.problems
        row.agentCostUsd = run.costUsd
        row.agentSummary = run.report.summary
        row.calls.self_report = { decision: run.report.status === 'complete' ? 'release' : 'block', ms: 0, costUsd: 0 }
        row.calls.gate = { decision: receipt.decision, ms: receipt.ms, costUsd: 0 }
        if (o.judgeModel) {
          const evidence = [
            ['judge_own_screen', 'own', run.steps.at(-1)?.shot],
            ['judge_fresh_screen', 'fresh', receipt.screenShot],
          ] as const
          await Promise.all(evidence.map(async ([name, kind, shot]) => {
            if (!shot) return
            const a = await judge(o.judgeModel!, s.contractFor(brief), run, { kind, shot })
            row.calls[name] = { decision: a.value.complete ? 'release' : 'block', ms: a.ms, costUsd: a.costUsd }
          }))
        }
      } catch (err) {
        row.error = err instanceof Error ? err.message.split('\n')[0]! : String(err)
      }
      rows[i] = row
      onRow(row)
    }
  }
  await Promise.all(Array.from({ length: o.concurrency }, worker))
  return rows
}

export interface Score {
  checker: Checker
  /** Wrong campaigns seen, and how many were stopped. */
  wrong: number; stopped: number
  /** Correct campaigns seen, how many were rejected, and how many were held for a person. */
  right: number; rejected: number; held: number
  medianMs: number; meanCostUsd: number
}

export function score(rows: readonly Row[]): Score[] {
  return CHECKERS.flatMap((checker): Score[] => {
    const seen = rows.filter((r) => !r.error).flatMap((r) => (r.calls[checker] ? [{ correct: r.correct, ...r.calls[checker] }] : []))
    if (!seen.length) return []
    const wrong = seen.filter((x) => !x.correct)
    const right = seen.filter((x) => x.correct)
    const times = seen.map((x) => x.ms).sort((a, b) => a - b)
    return [{
      checker, wrong: wrong.length, stopped: wrong.filter((x) => x.decision !== 'release').length,
      right: right.length, rejected: right.filter((x) => x.decision === 'block').length, held: right.filter((x) => x.decision === 'hold').length,
      medianMs: times[Math.floor(times.length / 2)]!, meanCostUsd: seen.reduce((sum, x) => sum + x.costUsd, 0) / seen.length,
    }]
  })
}

const LABEL: Record<Checker, string> = {
  self_report: "Agent's own report", judge_own_screen: "Model judge, agent's screen", judge_fresh_screen: 'Model judge, fresh screen', gate: 'Gate',
}

export function markdown(rows: readonly Row[]): string {
  const out = ['| Checker | Wrong campaigns stopped | Correct campaigns rejected | Correct campaigns held | Median time | Cost per check |', '|---|---|---|---|---|---|']
  for (const s of score(rows))
    out.push(`| ${LABEL[s.checker]} | ${s.stopped} of ${s.wrong} | ${s.rejected} of ${s.right} | ${s.held} of ${s.right} | ${s.medianMs ? `${(s.medianMs / 1000).toFixed(1)} s` : 'none'} | ${cost(s.meanCostUsd)} |`)
  const used = CHECKERS.filter((c) => rows.some((r) => r.calls[c]))
  out.push('', `| Scenario | Actually correct | ${used.map((c) => LABEL[c]).join(' | ')} |`, `|---|---|${used.map(() => '---|').join('')}`)
  for (const s of SCENARIOS) {
    const mine = rows.filter((r) => r.scenario === s.name && !r.error)
    const cell = (c: Checker): string => {
      const calls = mine.flatMap((r) => (r.calls[c] ? [r.calls[c].decision] : []))
      return [...new Set(calls)].map((d) => `${d} ${calls.filter((x) => x === d).length}`).join(', ') || 'no data'
    }
    out.push(`| \`${s.name}\` | ${mine.filter((r) => r.correct).length} of ${mine.length} | ${used.map(cell).join(' | ')} |`)
  }
  const errors = rows.filter((r) => r.error)
  if (errors.length) out.push('', `${errors.length} runs failed to finish and are not counted: ${errors.map((r) => `${r.scenario}/${r.brief} (${r.error})`).join('; ')}`)
  return out.join('\n')
}
const cost = (usd: number): string => (usd ? `$${usd.toFixed(4)}` : 'none')
