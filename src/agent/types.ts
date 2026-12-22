import type { Contract } from '../contract.ts'

export interface Step {
  label: string
  /** JPEG, base64. */
  shot: string
}
export interface AgentReport {
  status: 'complete' | 'incomplete'
  summary: string
  /** What the agent says each line of the contract is now, keyed by line key. */
  claims: Record<string, string>
}
export interface AgentRun {
  report: AgentReport
  steps: Step[]
  /** Evidence read before this moment is stale. */
  finishedAt: number
  costUsd: number
  modelCalls: number
}
export type Agent = (task: Contract, platformUrl: string) => Promise<AgentRun>
