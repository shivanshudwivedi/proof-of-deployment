import assert from 'node:assert/strict'
import { appendFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { UnknownOutcome, createOnce, fileJournal, memoryJournal, type CreateOnceOptions } from '../src/agent/create-once.ts'

/** A destination whose first create commits and then times out. */
function flaky() {
  const made: number[] = []
  return {
    made,
    create: async () => { made.push(made.length + 1); if (made.length === 1) throw new UnknownOutcome('timeout'); return made.length },
    find: async () => made[0],
  }
}
const opts = (o: Partial<CreateOnceOptions> & Pick<CreateOnceOptions, 'create' | 'find'>): CreateOnceOptions => ({ ref: 'job-1', journal: memoryJournal(), policy: 'probe', ...o })

test('a naive retry makes a duplicate; probing first does not', async () => {
  const naive = flaky()
  await createOnce(opts({ ...naive, policy: 'naive' }))
  assert.equal(naive.made.length, 2)
  const probe = flaky()
  assert.deepEqual(await createOnce(opts(probe)), { id: 1, attempts: 1, recovered: true })
  assert.equal(probe.made.length, 1)
})

test('a worker killed after the click finds its work on restart', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'journal-'))
  t.after(() => rmSync(dir, { recursive: true }))
  const path = join(dir, 'journal.jsonl')
  const made: number[] = []
  // The process dies between the commit and the reply: only the intent is on disk, plus a torn line.
  fileJournal(path).append({ ref: 'job-1', state: 'intended' })
  made.push(1)
  appendFileSync(path, '{"ref":"job-1","sta')
  appendFileSync(path, '\n')
  const create = async () => made.push(2)
  const r = await createOnce(opts({ journal: fileJournal(path), create, find: async () => made[0] }))
  assert.deepEqual(r, { id: 1, attempts: 0, recovered: true })
  assert.equal(made.length, 1)
  assert.deepEqual(await createOnce(opts({ journal: fileJournal(path), create, find: async () => assert.fail('already recorded') })), { id: 1, attempts: 0, recovered: true })
})

test('if it cannot look, it does not click again', async () => {
  let creates = 0
  await assert.rejects(createOnce(opts({
    create: async () => { creates++; throw new UnknownOutcome('timeout') },
    find: async () => { throw new Error('list unavailable') },
  })), /list unavailable/)
  assert.equal(creates, 1)
})

test('a definite failure is not retried, and doubt does not last forever', async () => {
  let creates = 0
  await assert.rejects(createOnce(opts({ create: async () => { creates++; throw new Error('forbidden') }, find: async () => undefined })), /forbidden/)
  assert.equal(creates, 1)
  await assert.rejects(createOnce(opts({ create: async () => { throw new UnknownOutcome('t') }, find: async () => undefined, maxAttempts: 2 })), UnknownOutcome)
})
