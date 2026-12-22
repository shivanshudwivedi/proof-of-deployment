import type { Filter } from '../contract.ts'

export interface Person {
  id: number
  Industry: string
  '# Employees': number
  Region: string
  'Lifecycle stage': string
}

const INDUSTRIES = ['Maritime', 'Healthcare', 'Fintech', 'Logistics', 'Education']
const REGIONS = ['North America', 'Europe', 'Asia Pacific']
const STAGES = ['Lead', 'Opportunity', 'Customer']
const SIZES = [40, 120, 400, 900, 1000, 1500, 4200, 12000]

/** 1,080 made-up people. Every combination is covered evenly, so counts are stable. */
export const PEOPLE: readonly Person[] = Array.from({ length: 1080 }, (_, i) => ({
  id: i + 1,
  Industry: INDUSTRIES[i % 5]!,
  Region: REGIONS[Math.floor(i / 5) % 3]!,
  'Lifecycle stage': STAGES[Math.floor(i / 15) % 3]!,
  '# Employees': SIZES[Math.floor(i / 45) % 8]!,
}))

/**
 * How the platform's sending engine evaluates a filter. Like many real tools it is
 * unforgiving: text in a number field is not an error, it just matches nobody.
 */
export function matches(person: Person, f: Filter): boolean {
  const actual = person[f.field]
  if (f.op === 'is not empty') return String(actual) !== ''
  if (typeof actual === 'number') {
    const wanted = Number(f.value.replace(/,/g, ''))
    if (f.value.trim() === '' || Number.isNaN(wanted)) return false
    if (f.op === '>=') return actual >= wanted
    if (f.op === '<=') return actual <= wanted
    return f.op === 'is' ? actual === wanted : actual !== wanted
  }
  const same = actual.toLowerCase() === f.value.trim().toLowerCase()
  if (f.op === 'is') return same
  if (f.op === 'is not') return !same
  return false
}

export const audience = (filters: readonly Filter[]): number[] =>
  PEOPLE.filter((p) => filters.every((f) => matches(p, f))).map((p) => p.id)
