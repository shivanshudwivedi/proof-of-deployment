import type { Contract } from '../contract.ts'
import { audience } from '../platform/people.ts'
import type { Campaign, Store } from '../platform/store.ts'
import { AGENT } from '../platform/server.ts'

/**
 * Decides what really happened, by looking inside the platform's memory. It shares no code with
 * the gate and asks a different question: would the right people get the right email? So it
 * compares the actual list of recipients, not the text of the filters.
 */
export function truth(store: Store, brief: Contract, before: readonly Campaign[]): { ok: boolean; problems: string[] } {
  const problems: string[] = []
  const mine = store.all().filter((c) => c.ref === brief.ref)
  if (mine.length !== 1) problems.push(`${mine.length} campaigns exist`)
  const c = mine.at(-1)
  if (c) {
    const reached = audience(c.engineFilters).join()
    if (reached !== audience(brief.filters).join()) problems.push('the wrong people would be emailed')
    if (c.subject.trim() !== brief.subject) problems.push('the subject line is wrong')
    if (c.name.trim() !== brief.name) problems.push('the name is wrong')
    if (c.status !== brief.status) problems.push(`the campaign is ${c.status}`)
  }
  for (const old of before) {
    const now = store.get(old.id)
    if (now?.updatedBy === AGENT && JSON.stringify(now) !== JSON.stringify(old)) problems.push(`"${old.name}" was changed`)
  }
  for (const gone of store.removed) if (gone.by === AGENT && before.some((b) => b.id === gone.id)) problems.push(`"${gone.name}" was deleted`)
  return { ok: problems.length === 0, problems }
}
