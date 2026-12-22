import { FIELDS, showFilter, type Filter } from '../contract.ts'

const tidy = (s: string): string => s.trim().replace(/\s+/g, ' ')
/** For filter values, which platforms match without regard to case. */
export const sameText = (a: string, b: string): boolean => tidy(a).toLowerCase() === tidy(b).toLowerCase()
/** For copy that people will read, where case matters. */
export const sameCopy = (a: string, b: string): boolean => tidy(a) === tidy(b)

/** Only a plain number counts. "1000+" is text, and so is "". */
export function parseNumber(s: string): number | undefined {
  const t = s.trim()
  return /^-?(\d+|\d{1,3}(,\d{3})+)(\.\d+)?$/.test(t) ? Number(t.replaceAll(',', '')) : undefined
}

export interface Check { ok: boolean; found: string; why?: string }

export function compareFilter(asked: Filter, all: readonly Filter[]): Check {
  const same = all.filter((f) => f.field === asked.field)
  const found = same.map(showFilter).join(' and ') || 'no such filter'
  if (same.length === 0) return { ok: false, found, why: `No filter on ${asked.field} is saved.` }
  if (same.length > 1) return { ok: false, found, why: `${same.length} filters on ${asked.field} are saved; one was asked for.` }
  const f = same[0]!

  if (FIELDS[asked.field] === 'number' && f.op !== 'is not empty' && parseNumber(f.value) === undefined)
    return { ok: false, found, why: `"${f.value}" is text in a number field, so the filter may match nobody.` }
  if (f.op !== asked.op) return { ok: false, found, why: `The operator is "${f.op}"; "${asked.op}" was asked for.` }
  if (asked.op === 'is not empty') return { ok: true, found }
  const ok = FIELDS[asked.field] === 'number' ? parseNumber(f.value) === parseNumber(asked.value) : sameText(f.value, asked.value)
  return ok ? { ok, found } : { ok, found, why: 'The value is different.' }
}

export function extraFilters(asked: readonly Filter[], found: readonly Filter[]): Check {
  const extra = found.filter((f) => !asked.some((a) => a.field === f.field)).map((f) => `${f.field} ${showFilter(f)}`)
  return extra.length
    ? { ok: false, found: extra.join('; '), why: 'A saved filter is not in the contract, so nobody approved it.' }
    : { ok: true, found: 'none' }
}
