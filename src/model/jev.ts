import { z } from 'zod'
import type { Triage } from '../gate/gate.ts'

const Response = z.object({
  answers: z.object({ relation: z.object({ choice: z.string(), probabilities: z.record(z.string(), z.number()) }) }),
})
const OPINION: Record<string, string> = {
  same_meaning: 'probably means the same thing, written differently',
  different_meaning: 'probably selects different people',
  cannot_tell: 'cannot tell from the text alone',
}

/**
 * Asks Jev, a decision model, whether a mismatched filter is a formatting difference or a real one.
 * The answer is a note for the reviewer. The line stays a MISMATCH whatever it says.
 */
export function jevTriage(apiKey: string, options: { model?: string; endpoint?: string } = {}): Triage {
  return async (field, asked, found) => {
    const res = await fetch(options.endpoint ?? 'https://api.typesafe.ai/v1/systemone', {
      method: 'POST',
      headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
      signal: AbortSignal.timeout(5_000),
      body: JSON.stringify({
        model: options.model ?? 'jev-1.16.0',
        state: { field, asked, found },
        questions: {
          relation: {
            type: 'choice',
            instructions: 'An audience filter on `field` was requested as `asked` and saved as `found`. Do both select the same people?',
            criteria: {
              same_meaning: 'Both select the same people; only the wording or formatting differs',
              different_meaning: 'They select different people',
              cannot_tell: 'It depends on how the platform stores or evaluates this field',
            },
          },
        },
      }),
    })
    if (!res.ok) throw new Error(`Jev returned ${res.status}`)
    const { choice, probabilities } = Response.parse(await res.json()).answers.relation
    return `Jev: ${OPINION[choice] ?? choice} (${Math.round((probabilities[choice] ?? 0) * 100)}%)`
  }
}
