import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { closeBrowser } from './agent/browser.ts'
import { modelAgent } from './agent/model.ts'
import { scriptedAgent } from './agent/scripted.ts'
import { bench, markdown } from './bench/bench.ts'
import { BRIEF_TEXTS, UNSEEN_BRIEF_TEXTS } from './bench/briefs.ts'
import { fuzz } from './bench/fuzz.ts'
import { preflightBench } from './bench/preflight-bench.ts'
import { BRIEFS, SCENARIOS } from './bench/scenarios.ts'
import { jevTriage } from './model/jev.ts'
import { FAULTS, FAULT_NAMES } from './platform/faults.ts'
import { startPlatform } from './platform/server.ts'
import { preflight, type Preflight } from './preflight/preflight.ts'
import { renderReceipt } from './receipt/render.ts'
import { runJob } from './run.ts'

const HELP = `Usage: npx tsx src/cli.ts <command> [options]

  demo      Run one job and write its receipt to out/
              --scenario <name>        default wrong_operator
              --agent scripted|model   default scripted
              --retry naive|probe      scripted agent only, default naive
              --preflight              first check the contract against the written brief (uses a model)
              --launch                 launch the campaign if it is released
              --edit-before-launch     the same, but someone edits it first
              --exit-code              exit 1 if blocked, 2 if held, 3 if the preflight stops the job
  preflight Check a contract against its written brief, without starting an agent (uses a model)
              --scenario contract_gap  try a contract that forgot something
  bench     Run every scenario against three briefs and write results to out/
              --agent scripted|model   default scripted
              --judges                 also ask a model to judge each run
              --concurrency <n>        default 6
  fuzz      Damage correct campaigns at random and compare the gate with the oracle
              --cases <n>              default 20000
              --seed <n>               first case number, default 1
  bench-preflight  Measure the preflight on nine briefs and 144 broken contracts (uses a model)
              --repeats <n>            default 3
              --unseen                 three briefs that were not used during development
  platform  Start the simulated platform to click through by hand
              --scenario <name>  default none
              --port <n>         default 4173

  Model runs use the local "claude" command and your own account.
  --agent-model <id>  default claude-haiku-5-5
  --judge-model <id>  default claude-sonnet-5-6
  --reader-model <id> reads the brief, default claude-haiku-5-5
  Set TYPESAFE_API_KEY to add a Jev note to mismatched filters in "demo".

Scenarios:
${SCENARIOS.map((s) => `  ${s.name.padEnd(22)}${s.about}`).join('\n')}`

const { values: v, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    scenario: { type: 'string' }, agent: { type: 'string', default: 'scripted' },
    retry: { type: 'string', default: 'naive' }, 'exit-code': { type: 'boolean', default: false }, judges: { type: 'boolean', default: false },
    concurrency: { type: 'string', default: '6' }, port: { type: 'string', default: '4173' },
    preflight: { type: 'boolean', default: false }, unseen: { type: 'boolean', default: false }, launch: { type: 'boolean', default: false }, 'edit-before-launch': { type: 'boolean', default: false },
    cases: { type: 'string', default: '20000' }, seed: { type: 'string', default: '1' }, repeats: { type: 'string', default: '3' }, help: { type: 'boolean', default: false },
    'agent-model': { type: 'string', default: 'claude-haiku-5-5' }, 'judge-model': { type: 'string', default: 'claude-sonnet-5-6' },
    'reader-model': { type: 'string', default: 'claude-haiku-5-5' },
  },
})
const oneOf = <T extends string>(name: string, value: string, allowed: readonly T[]): T => {
  if ((allowed as readonly string[]).includes(value)) return value as T
  console.error(`Unknown ${name} "${value}". Choose one of: ${allowed.join(', ')}`)
  process.exit(64)
}

const whole = (name: string, value: string): number => {
  if (/^[1-9]\d*$/.test(value)) return Number(value)
  console.error(`--${name} must be a whole number above 0`)
  process.exit(64)
}

const WORDS = { covered: 'covered', missing: 'NOT IN CONTRACT', different: 'DIFFERENT', uncheckable: 'cannot be checked', unasked: 'NOT IN BRIEF' }
function showPreflight(p: Preflight): void {
  console.log(`\nBrief      ${p.brief.replaceAll('\n', '\n           ')}\n`)
  for (const f of p.findings) {
    const detail = f.verdict === 'different' ? `brief: ${f.brief}  contract: ${f.contract}` : f.brief ?? f.contract ?? ''
    console.log(`  ${WORDS[f.verdict].padEnd(18)}${f.quote ? `"${f.quote}"` : ''}${detail ? `${f.quote ? '\n                    ' : ''}${detail}` : ''}`)
  }
  console.log(p.clear ? '\nPreflight  The contract covers the brief.' : '\nPreflight  STOPPED. A person should settle the lines in capitals before the agent starts.')
}

async function runPreflight(): Promise<void> {
  const scenario = SCENARIOS.find((s) => s.name === oneOf('scenario', v.scenario ?? 'contract_gap', SCENARIOS.map((s) => s.name)))!
  const p = await preflight(v['reader-model'], BRIEF_TEXTS[BRIEFS[0]!.ref]![0]!.text, scenario.contractFor(BRIEFS[0]!))
  showPreflight(p)
  if (v['exit-code'] && !p.clear) process.exitCode = 3
}

async function runFuzz(): Promise<void> {
  const r = await fuzz(whole('cases', v.cases), whole('seed', v.seed))
  console.log(`${r.cases} cases\nWrong campaigns     ${r.wrong}, of which ${r.escaped.length} were released\nCorrect campaigns   ${r.right}, of which ${r.refused.length} were refused`)
  for (const c of r.escaped.slice(0, 5)) console.log(`  released: seed ${c.seed}, ${c.changes.join(' then ')}: ${c.problems.join('; ')}`)
  if (r.escaped.length) process.exitCode = 1
}

async function runPreflightBench(): Promise<void> {
  const rows = await preflightBench(v.unseen ? UNSEEN_BRIEF_TEXTS : BRIEF_TEXTS, v['reader-model'], whole('repeats', v.repeats), whole('concurrency', v.concurrency), () => process.stderr.write('.'))
  const sum = (f: (r: (typeof rows)[number]) => number): number => rows.reduce((n, r) => n + f(r), 0)
  mkdirSync('out', { recursive: true })
  writeFileSync(`out/bench-preflight${v.unseen ? '-unseen' : ''}.json`, `${JSON.stringify({ date: new Date().toISOString().slice(0, 10), model: v['reader-model'], rows }, null, 2)}\n`)
  console.log(`\n${rows.length} readings by ${v['reader-model']}
Broken contracts caught      ${sum((r) => r.broken - r.missed.length)} of ${sum((r) => r.broken)}
Good contracts questioned    ${rows.filter((r) => r.falseAlarms.length).length} of ${rows.length}
Uncheckable requests found   ${rows.filter((r) => r.uncheckableFound).length} of ${rows.length}
Cost per reading             $${(sum((r) => r.costUsd) / rows.length).toFixed(4)}`)
  for (const r of rows) if (r.missed.length || r.falseAlarms.length || !r.uncheckableFound) console.log(`  ${r.brief} wording ${r.wording}: missed [${r.missed.join(', ')}] questioned [${r.falseAlarms.join(', ')}] uncheckable ${r.uncheckableFound ? 'found' : 'NOT FOUND'}`)
}

async function demo(): Promise<void> {
  const scenario = SCENARIOS.find((s) => s.name === oneOf('scenario', v.scenario ?? 'wrong_operator', SCENARIOS.map((s) => s.name)))!
  const agent = oneOf('agent', v.agent, ['scripted', 'model'] as const) === 'model'
    ? modelAgent(v['agent-model']) : scriptedAgent({ retry: oneOf('retry', v.retry, ['naive', 'probe'] as const) })
  const brief = BRIEFS[0]!
  const key = process.env.TYPESAFE_API_KEY
  const contract = scenario.contractFor(brief)
  const checked = v.preflight ? await preflight(v['reader-model'], BRIEF_TEXTS[brief.ref]![0]!.text, contract) : undefined
  if (checked) showPreflight(checked)
  if (checked && !checked.clear) {
    if (v['exit-code']) process.exitCode = 3
    return
  }
  const { run, receipt, truth, permit, launch } = await runJob({
    agent, brief, contract, fault: scenario.fault, ...(key ? { triage: jevTriage(key) } : {}),
    ...(v['edit-before-launch'] ? { launch: 'after an edit' } : v.launch ? { launch: 'now' } : {}),
  })

  mkdirSync('out', { recursive: true })
  const { screenShot: _, ...data } = receipt
  writeFileSync(`out/${scenario.name}.json`, `${JSON.stringify({ report: run.report, receipt: data }, null, 2)}\n`)
  writeFileSync(`out/${scenario.name}.html`, renderReceipt(receipt, run, `Scenario: ${scenario.about}`, {
    ...(permit ? { permit } : {}), ...(launch ? { launch } : {}), ...(checked ? { preflight: checked } : {}),
  }))

  console.log(`\nScenario   ${scenario.about}\nAgent      "${run.report.summary}" (${run.report.status})\nGate       ${receipt.decision.toUpperCase()}\nReally     ${truth.ok ? 'correct' : truth.problems.join('; ')}\n`)
  for (const l of receipt.lines) console.log(`  ${l.verdict.padEnd(9)} ${l.label.padEnd(34)} asked ${l.asked}  found ${l.found}${l.why ? `\n            ${l.why}` : ''}`)
  if (launch) console.log(`\nLaunch     ${launch.launched === true ? 'LAUNCHED, and read back as live' : `${launch.launched === false ? 'REFUSED' : 'UNKNOWN'}. ${launch.why}`}`)
  console.log(`\nReceipt    out/${scenario.name}.html`)
  if (v['exit-code']) process.exitCode = { release: 0, block: 1, hold: 2 }[receipt.decision]
}

async function runBench(): Promise<void> {
  const agent = oneOf('agent', v.agent, ['scripted', 'model'] as const)
  const concurrency = whole('concurrency', v.concurrency)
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

const commands: Record<string, () => Promise<void>> = { demo, preflight: runPreflight, bench: runBench, fuzz: runFuzz, 'bench-preflight': runPreflightBench, platform }
const command = commands[positionals[0] ?? '']
if (v.help || !command) {
  console.log(HELP)
  process.exitCode = v.help || !positionals[0] ? 0 : 64
} else {
  await command()
  await closeBrowser()
}
