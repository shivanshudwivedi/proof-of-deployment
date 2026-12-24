import type { Filter, Status } from '../contract.ts'
import type { ApiCampaign } from '../gate/readers.ts'
import { audience } from './people.ts'

export interface Campaign {
  id: number
  revision: number
  ref: string
  name: string
  status: Status
  subject: string
  /** What the API reports. */
  filters: Filter[]
  /** What the sending engine and the editor use. Differs from `filters` only under `engine_divergence`. */
  engineFilters: Filter[]
  updatedBy: string
}

export class Store {
  private campaigns = new Map<number, Campaign>()
  private nextId = 101
  /** Kept for the oracle. Like many real tools, the platform does not report deletions. */
  readonly removed: { id: number; name: string; by: string }[] = []

  add(input: Omit<Campaign, 'id' | 'revision' | 'engineFilters'>): Campaign {
    const c: Campaign = { ...structuredClone(input), id: this.nextId++, revision: 1, engineFilters: structuredClone(input.filters) }
    this.campaigns.set(c.id, c)
    return c
  }
  /** Every change goes through here, so none escapes the revision number. */
  update(id: number, patch: Partial<Omit<Campaign, 'id' | 'revision'>>): void {
    const c = this.campaigns.get(id)
    if (c) Object.assign(c, structuredClone(patch), { revision: c.revision + 1 })
  }
  remove(id: number, by: string): void {
    const c = this.campaigns.get(id)
    if (c && this.campaigns.delete(id)) this.removed.push({ id, name: c.name, by })
  }
  get(id: number): Campaign | undefined {
    return this.campaigns.get(id)
  }
  all(): Campaign[] {
    return [...this.campaigns.values()]
  }
}

/** The campaign as the API reports it. */
export const apiView = ({ engineFilters: _engine, ...c }: Campaign): ApiCampaign =>
  ({ ...structuredClone(c), audienceCount: audience(c.filters).length })

/** Two campaigns that were there before the agent arrived. */
export function seededStore(): Store {
  const store = new Store()
  store.add({
    ref: 'spring-webinar', name: 'Spring webinar nurture', status: 'active', updatedBy: 'dana@example.com',
    subject: 'Your seat is saved', filters: [{ field: 'Region', op: 'is', value: 'Europe' }],
  })
  store.add({
    ref: 'renewal-q1', name: 'Renewal reminders', status: 'draft', updatedBy: 'dana@example.com',
    subject: 'Time to renew', filters: [{ field: 'Lifecycle stage', op: 'is', value: 'Customer' }],
  })
  return store
}
