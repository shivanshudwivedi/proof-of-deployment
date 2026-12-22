import type { Filter, Status } from '../contract.ts'

export interface Campaign {
  id: number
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

  add(input: Omit<Campaign, 'id' | 'engineFilters'>): Campaign {
    const c: Campaign = { ...structuredClone(input), id: this.nextId++, engineFilters: structuredClone(input.filters) }
    this.campaigns.set(c.id, c)
    return c
  }
  get(id: number): Campaign | undefined {
    return this.campaigns.get(id)
  }
  all(): Campaign[] {
    return [...this.campaigns.values()]
  }
}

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
