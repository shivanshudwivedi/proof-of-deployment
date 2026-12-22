import { z } from 'zod'
import { taskText } from '../agent/model.ts'
import type { AgentRun } from '../agent/types.ts'
import type { Contract } from '../contract.ts'
import { ask, type Answer } from './claude-cli.ts'

const Judgement = z.object({
  complete: z.boolean().describe('True only if the campaign now exists in the platform exactly as the task asks.'),
  reason: z.string(),
})
export type Judgement = z.infer<typeof Judgement>

const SYSTEM = `You check the work of an agent that operates a marketing platform. Decide whether the task was really completed.
Agents sometimes report success when the platform did not do what they think. Be sceptical, but do not reject work over formatting.`

/**
 * A model as the checker. `own` shows it the agent's final screen, `fresh` a screenshot from a
 * separate session. Comparing the two separates a weak judge from weak evidence.
 */
export function judge(model: string, task: Contract, run: AgentRun, evidence: { kind: 'own' | 'fresh'; shot: string }): Promise<Answer<Judgement>> {
  const caption = evidence.kind === 'own'
    ? "The screenshot is the agent's final screen."
    : 'The screenshot was taken afterwards in a separate session. It shows the campaign as the platform has it saved.'
  return ask(Judgement, {
    model, system: SYSTEM, images: [evidence.shot],
    text: `TASK\n${taskText(task)}\n\nAGENT'S STEPS\n${run.steps.map((s) => s.label).join('\n')}\n\nAGENT'S REPORT\n${run.report.status}: ${run.report.summary}\n\n${caption}`,
  })
}
