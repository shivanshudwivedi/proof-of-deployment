import { randomUUID } from 'node:crypto'
import type { Agent, AgentRun } from './agent/types.ts'
import { truth } from './bench/oracle.ts'
import type { Contract } from './contract.ts'
import { verify, type Receipt, type Triage } from './gate/gate.ts'
import { issuePermit, launch, platformLauncher, type LaunchResult, type Permit } from './gate/launch.ts'
import { platformReaders } from './gate/readers.ts'
import type { Fault } from './platform/faults.ts'
import { AGENT, SLOW_COMMIT_MS, startPlatform } from './platform/server.ts'

export interface Outcome {
  run: AgentRun
  receipt: Receipt
  truth: { ok: boolean; problems: string[] }
  permit?: Permit
  launch?: LaunchResult
}

/** One job from start to finish: read, let the agent act, verify, and launch if asked to. */
export async function runJob(o: { agent: Agent; brief: Contract; contract?: Contract; fault: Fault; triage?: Triage; launch?: 'now' | 'after an edit' }): Promise<Outcome> {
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
    const outcome: Outcome = { run, receipt, truth: truth(platform.store, o.brief, initial) }

    const key = randomUUID()
    const permit = issuePermit(receipt, key)
    if (permit) outcome.permit = permit
    if (permit && o.launch) {
      if (o.launch === 'after an edit') platform.store.update(permit.campaignId, { subject: 'Edited after the check', updatedBy: 'dana@example.com' })
      outcome.launch = await launch({
        permit, key, contract: receipt.contract, contractDigest: receipt.contractDigest,
        launcher: platformLauncher(platform.url, platform.launchToken, readers.api),
      })
    }
    return outcome
  } finally {
    await platform.close()
  }
}
