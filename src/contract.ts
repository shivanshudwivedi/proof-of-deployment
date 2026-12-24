import { createHash } from 'node:crypto'
import { z } from 'zod'

/** Every field a filter can target, with its type. The type decides how values are compared. */
export const FIELDS = {
  Industry: 'text',
  '# Employees': 'number',
  Region: 'text',
  'Lifecycle stage': 'text',
} as const
export type Field = keyof typeof FIELDS
export const FIELD_NAMES = Object.keys(FIELDS) as Field[]

export const OPS = ['is', 'is not', '>=', '<=', 'is not empty'] as const
export type Op = (typeof OPS)[number]

export const FilterSchema = z.object({
  field: z.enum(FIELD_NAMES as [Field, ...Field[]]),
  op: z.enum(OPS),
  value: z.string().default(''),
})
export type Filter = z.infer<typeof FilterSchema>

export const STATUSES = ['draft', 'active'] as const
export type Status = (typeof STATUSES)[number]
export const StatusValue = z.enum(STATUSES)

/**
 * What a person approved, written down before the agent acts.
 * `ref` is the idempotency marker: it is stored on the created object so that
 * a retry, a restart or the gate can find it again.
 */
export const ContractSchema = z
  .object({
    ref: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{3,63}$/, 'use 4 to 64 letters, digits, dashes or underscores'),
    name: z.string().min(1),
    subject: z.string().min(1),
    status: StatusValue,
    filters: z.array(FilterSchema).min(1),
    audience: z.object({ min: z.number().int().min(0), max: z.number().int().min(0) }),
  })
  .refine((c) => c.audience.min <= c.audience.max, { message: 'audience.min must not exceed audience.max' })
  .refine((c) => new Set(c.filters.map((f) => f.field)).size === c.filters.length, {
    message: 'one filter per field: the gate reports each field on its own line',
  })
export type Contract = z.infer<typeof ContractSchema>

/** JSON with sorted keys, so the same content always produces the same digest. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined)
    entries.sort(([a], [b]) => (a < b ? -1 : 1))
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`
  }
  return JSON.stringify(value)
}

export const digest = (value: unknown): string =>
  createHash('sha256').update(canonicalJson(value)).digest('hex')

export const showFilter = (f: Filter): string => (f.op === 'is not empty' ? f.op : `${f.op} ${f.value}`)
