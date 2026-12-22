import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ContractSchema, digest, type Filter } from '../src/contract.ts'
import { compareFilter, extraFilters, parseNumber, sameCopy, sameText } from '../src/gate/compare.ts'
import { audience } from '../src/platform/people.ts'

const employees: Filter = { field: '# Employees', op: '>=', value: '1000' }

test('numbers: separators are fine, anything else is text', () => {
  assert.equal(parseNumber('1,000'), 1000)
  assert.equal(parseNumber(' 1000 '), 1000)
  for (const bad of ['1000+', '', '1,00', '1e3', 'abc', '1 000']) assert.equal(parseNumber(bad), undefined, bad)
})

test('a filter passes when only its formatting differs', () => {
  assert.equal(compareFilter(employees, [{ ...employees, value: '1,000' }]).ok, true)
  assert.equal(compareFilter({ field: 'Region', op: 'is', value: 'North America' }, [{ field: 'Region', op: 'is', value: 'north  america' }]).ok, true)
})

test('a filter fails when missing, repeated, or changed', () => {
  for (const saved of [[], [employees, employees], [{ ...employees, op: 'is' as const }], [{ ...employees, value: '100' }], [{ ...employees, op: 'is' as const, value: '1000+' }]])
    assert.equal(compareFilter(employees, saved).ok, false, JSON.stringify(saved))
})

test('a filter nobody asked for is reported', () => {
  assert.equal(extraFilters([employees], [employees]).ok, true)
  assert.equal(extraFilters([employees], [employees, { field: 'Region', op: 'is', value: 'Europe' }]).ok, false)
})

test('case matters in copy, not in filter values', () => {
  assert.equal(sameCopy('Hello there', 'hello there'), false)
  assert.equal(sameCopy(' Hello  there ', 'Hello there'), true)
  assert.equal(sameText('Europe', 'EUROPE'), true)
})

test('text in a number field matches nobody in the simulated engine', () => {
  assert.equal(audience([{ field: '# Employees', op: 'is', value: '1000+' }]).length, 0)
  assert.ok(audience([employees]).length > 0)
})

test('digest ignores key order and notices content', () => {
  assert.equal(digest({ a: 1, b: [{ c: 2, d: 3 }] }), digest({ b: [{ d: 3, c: 2 }], a: 1 }))
  assert.notEqual(digest({ a: 1 }), digest({ a: 2 }))
})

test('contracts that cannot be checked line by line are refused', () => {
  const ok = { ref: 'abcd', name: 'n', subject: 's', status: 'draft', filters: [employees], audience: { min: 1, max: 2 } }
  assert.equal(ContractSchema.safeParse(ok).success, true)
  assert.equal(ContractSchema.safeParse({ ...ok, filters: [employees, employees] }).success, false)
  assert.equal(ContractSchema.safeParse({ ...ok, audience: { min: 3, max: 2 } }).success, false)
})
