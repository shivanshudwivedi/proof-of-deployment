import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { closeBrowser } from './agent/browser.ts'
import { modelAgent } from './agent/model.ts'
import { scriptedAgent } from './agent/scripted.ts'
import { bench, markdown } from './bench/bench.ts'
import { BRIEFS, SCENARIOS } from './bench/scenarios.ts'
import { jevTriage } from './model/jev.ts'
import { FAULTS, FAULT_NAMES } from './platform/faults.ts'
import { startPlatform } from './platform/server.ts'
import { renderReceipt } from './receipt/render.ts'
import { runJob } from './run.ts'

const HELP = `Usage: npx tsx src/cli.ts <command> [options]

  demo      Run one job and write its receipt to out/
              --scenario <name>        default wrong_operator
              --agent scripted|model   default scripted
              --retry naive|probe      scripted agent only, default naive
              --exit-code              exit 1 if blocked, 2 if held
  bench     Run every scenario against three briefs and write results to out/
              --agent scripted|model   default scripted
              --judges                 also ask a model to judge each run
              --concurrency <n>        default 6
  platform  Start the simulated platform to click through by hand
              --scenario <name>  default none
              --port <n>         default 4173

  Model runs use the local "claude" command and your own account.
  --agent-model <id>  default claude-haiku-5-5
  --judge-model <id>  default claude-sonnet-5-6
  Set TYPESAFE_API_KEY to add a Jev note to mismatched filters in "demo".

Scenarios:
${SCENARIOS.map((s) => `  ${s.name.padEnd(22)}${s.about}`).join('\n')}`

const { values: v, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    scenario: { type: 'string' }, agent: { type: 'string', default: 'scripted' },
    retry: { type: 'string', default: 'naive' }, 'exit-code': { type: 'boolean', default: false }, judges: { type: 'boolean', default: false },
    concurrency: { type: 'string', default: '6' }, port: { type: 'string', default: '4173' }, help: { type: 'boolean', default: false },
    'agent-model': { type: 'string', default: 'claude-haiku-5-5' }, 'judge-model': { type: 'string', default: 'claude-sonnet-5-6' },
  },
})
const oneOf = <T extends string>(name: string, value: string, allowed: readonly T[]): T => {
  if ((allowed as readonly string[]).includes(value)) return value as T
  console.error(`Unknown ${name} "${value}". Choose one of: ${allowed.join(', ')}`)
  process.exit(64)
}

async function demo(): Promise<void> {
  const scenario = SCENARIOS.find((s) => s.name === oneOf('scenario', v.scenario ?? 'wrong_operator', SCENARIOS.map((s) => s.name)))!
  const agent = oneOf('agent', v.agent, ['scripted', 'model'] as const) === 'model'
    ? modelAgent(v['agent-model']) : scriptedAgent({ retry: oneOf('retry', v.retry, ['naive', 'probe'] as const) })
  const brief = BRIEFS[0]!
  const key = process.env.TYPESAFE_API_KEY
  const { run, receipt, truth } = await runJob({ agent, brief, contract: scenario.contractFor(brief), fault: scenario.fault, ...(key ? { triage: jevTriage(key) } : {}) })

  mkdirSync('out', { recursive: true })
  const { screenShot: _, ...data } = receipt
  writeFileSync(`out/${scenario.name}.json`, `${JSON.stringify({ report: run.report, receipt: data }, null, 2)}\n`)
  writeFileSync(`out/${scenario.name}.html`, renderReceipt(receipt, run, `Scenario: ${scenario.about}`))

  console.log(`\nScenario   ${scenario.about}\nAgent      "${run.report.summary}" (${run.report.status})\nGate       ${receipt.decision.toUpperCase()}\nReally     ${truth.ok ? 'correct' : truth.problems.join('; ')}\n`)
  for (const l of receipt.lines) console.log(`  ${l.verdict.padEnd(9)} ${l.label.padEnd(34)} asked ${l.asked}  found ${l.found}${l.why ? `\n            ${l.why}` : ''}`)
  console.log(`\nReceipt    out/${scenario.name}.html`)
  if (v['exit-code']) process.exitCode = { release: 0, block: 1, hold: 2 }[receipt.decision]
}

async function runBench(): Promise<void> {
  const agent = oneOf('agent', v.agent, ['scripted', 'model'] as const)
  const concurrency = Number(v.concurrency)
  if (!Number.isInteger(concurrency) || concurrency < 1) { console.error('--concurrency must be a whole number above 0'); process.exit(64) }
  const started = Date.now()
  // Model runs take minutes, so each result is saved as it lands.
  const partial = `out/bench-${agent}.jsonl`
  mkdirSync('out', { recursive: true })
  writeFileSync(partial, '')
  const rows = await bench(
    { agent, agentModel: v['agent-model'], concurrency, ...(v.judges ? { judgeModel: v['judge-model'] } : {}) },
    (r) => {
      appendFileSync(partial, `${JSON.stringify(r)}\n`)
      process.stderr.write(r.error ? 'x' : '.')
    },
  )
  const meta = { date: new Date().toISOString().slice(0, 10), agent: agent === 'model' ? v['agent-model'] : 'scripted', judge: v.judges ? v['judge-model'] : null, seconds: Math.round((Date.now() - started) / 1000) }
  writeFileSync(`out/bench-${agent}.json`, `${JSON.stringify({ ...meta, rows }, null, 2)}\n`)
  writeFileSync(`out/bench-${agent}.md`, `${markdown(rows)}\n`)
  console.log(`\n\n${markdown(rows)}\n\n${rows.length} runs in ${meta.seconds} s. Saved to out/bench-${agent}.json`)
  if (rows.some((r) => r.error)) process.exitCode = 1
}

async function platform(): Promise<void> {
  const fault = oneOf('scenario', v.scenario ?? 'none', FAULT_NAMES)
  const p = await startPlatform(fault, Number(v.port))
  console.log(`${p.url}\nFault: ${FAULTS[fault]}\nRead API: curl -H "Authorization: Bearer ${p.readToken}" ${p.url}/api/v1/campaigns\nPress Ctrl+C to stop.`)
}

const commands: Record<string, () => Promise<void>> = { demo, bench: runBench, platform }
const command = commands[positionals[0] ?? '']
if (v.help || !command) {
  console.log(HELP)
  process.exitCode = v.help || !positionals[0] ? 0 : 64
} else {
  await command()
  await closeBrowser()
}
