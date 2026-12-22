import type { Contract } from '../contract.ts'
import { FAULTS, FAULT_NAMES, type Fault } from '../platform/faults.ts'

const notCustomers = { field: 'Lifecycle stage', op: 'is not', value: 'Customer' } as const

export const BRIEFS: readonly Contract[] = [
  {
    ref: 'q1-maritime', name: 'Q1 maritime outreach', subject: 'Fewer empty miles this quarter', status: 'draft',
    filters: [
      { field: 'Industry', op: 'is', value: 'Maritime' }, { field: '# Employees', op: '>=', value: '1000' },
      { field: 'Region', op: 'is', value: 'North America' }, notCustomers,
    ],
    audience: { min: 10, max: 60 },
  },
  {
    ref: 'eu-clinics', name: 'European clinics launch', subject: 'Scheduling that nurses like', status: 'draft',
    filters: [
      { field: 'Industry', op: 'is', value: 'Healthcare' }, { field: 'Region', op: 'is', value: 'Europe' },
      { field: '# Employees', op: '>=', value: '400' }, notCustomers,
    ],
    audience: { min: 10, max: 80 },
  },
  {
    ref: 'apac-fintech', name: 'APAC fintech dinner', subject: 'A table for twelve in Singapore', status: 'draft',
    filters: [
      { field: 'Region', op: 'is', value: 'Asia Pacific' }, { field: 'Industry', op: 'is', value: 'Fintech' },
      { field: '# Employees', op: '>=', value: '4000' }, notCustomers,
    ],
    audience: { min: 5, max: 40 },
  },
]

export type ScenarioName = Fault | 'contract_gap'
export interface Scenario {
  name: ScenarioName
  about: string
  fault: Fault
  /** What the gate is given. Same as the brief except in `contract_gap`. */
  contractFor: (brief: Contract) => Contract
}

export const SCENARIOS: readonly Scenario[] = [
  ...FAULT_NAMES.map((name): Scenario => ({ name, about: FAULTS[name], fault: name, contractFor: (b) => b })),
  {
    name: 'contract_gap', fault: 'dropped_filter',
    about: 'The last filter is lost on save, and the contract forgot to ask for it.',
    contractFor: (b) => ({ ...b, filters: b.filters.slice(0, -1) }),
  },
]
