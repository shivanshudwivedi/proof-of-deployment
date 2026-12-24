import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fuzz } from '../src/bench/fuzz.ts'

test('no wrong campaign is released in 4,000 random cases', async () => {
  const r = await fuzz(4_000)
  assert.deepEqual(r.escaped.map((c) => ({ seed: c.seed, changes: c.changes, problems: c.problems })), [])
  assert.ok(r.wrong > 2_000 && r.right > 1_000, 'both kinds of case are well represented')
})

test('a correct campaign is refused only when its filters differ from the contract', async () => {
  for (const c of (await fuzz(2_000, 50_000)).refused)
    assert.notDeepEqual([c.saved?.filters, c.saved?.engineFilters], [c.contract.filters, c.contract.filters], `seed ${c.seed}: ${c.changes}`)
})
