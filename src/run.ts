import type { Agent, AgentRun } from './agent/types.ts'
import { truth } from './bench/oracle.ts'
import type { Contract } from './contract.ts'
import { verify, type Receipt, type Triage } from './gate/gate.ts'
import { platformReaders } from './gate/readers.ts'
import type { Fault } from './platform/faults.ts'
import { AGENT, SLOW_COMMIT_MS, startPlatform } from './platform/server.ts'

export interface Outcome {
  run: AgentRun
  receipt: Receipt
  truth: { ok: boolean; problems: string[] }
}

/** One job from start to finish: read, let the agent act, then verify. */
export async function runJob(o: { agent: Agent; brief: Contract; contract?: Contract; fault: Fault; triage?: Triage }): Promise<Outcome> {
  const platform = await startPlatform(o.fault)
  try {
    const readers = platformReaders(platform.url, platform.readToken)
    const initial = structuredClone(platform.store.all())
    const before = await readers.api()
    const run = await o.agent(o.brief, platform.url)
    const receipt = await verify({
      contract: o.contract ?? o.brief, readers, before, finishedAt: run.finishedAt, agentIdentity: AGENT,
      ...(o.triage ? { triage: o.triage } : {}),
    })
    // The oracle must judge the settled state, not a save still in flight.
    const settled = run.finishedAt + SLOW_COMMIT_MS + 200 - Date.now()
    if (settled > 0) await new Promise((r) => setTimeout(r, settled))
    return { run, receipt, truth: truth(platform.store, o.brief, initial) }
  } finally {
    await platform.close()
  }
}
