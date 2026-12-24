import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { BRIEFS } from '../src/bench/scenarios.ts'
import { digest } from '../src/contract.ts'
import type { Receipt } from '../src/gate/gate.ts'
import { issuePermit, launch, platformLauncher, type Launcher, type Permit } from '../src/gate/launch.ts'
import type { ApiSnapshot } from '../src/gate/readers.ts'
import { startPlatform } from '../src/platform/server.ts'

const contract = BRIEFS[0]!
const contractDigest = digest(contract)
const KEY = 'gate-key'

async function checkedCampaign(t: TestContext) {
  const p = await startPlatform()
  t.after(() => p.close())
  const { ref, name, subject, status, filters } = contract
  const { id, revision } = p.store.add({ ref, name, subject, status, filters, updatedBy: 'agent@example.com' })
  const receipt = { decision: 'release', contractDigest, target: { id, revision } } as Receipt
  const read = async () => (await (await fetch(`${p.url}/api/v1/campaigns`, { headers: { authorization: `Bearer ${p.readToken}` } })).json()) as ApiSnapshot
  const launcher = platformLauncher(p.url, p.launchToken, read)
  const go = (o: { permit?: Permit; launcher?: Launcher; now?: number; contractDigest?: string } = {}) =>
    launch({ permit: issuePermit(receipt, KEY)!, contract, contractDigest, key: KEY, launcher, ...o })
  const edit = () => p.store.update(id, { subject: 'Edited by a coworker', updatedBy: 'dana@example.com' })
  return { p, id, receipt, launcher, go, edit, status: () => p.store.get(id)?.status }
}
const why = (r: Awaited<ReturnType<typeof launch>>): string => ('why' in r ? r.why : 'launched')

test('launches what was checked, once', async (t) => {
  const c = await checkedCampaign(t)
  assert.deepEqual(await c.go(), { launched: true })
  assert.equal(c.status(), 'active')
  assert.match(why(await c.go()), /already live/)
})

test('refuses when someone edits between the check and the launch', async (t) => {
  const c = await checkedCampaign(t)
  c.edit()
  assert.match(why(await c.go()), /dana@example.com changed the campaign/)
  assert.equal(c.status(), 'draft')
})

test('refuses when the edit lands after the last look, in the final instant', async (t) => {
  const c = await checkedCampaign(t)
  const r = await c.go({ launcher: { read: c.launcher.read, activate: (id, rev) => { c.edit(); return c.launcher.activate(id, rev) } } })
  assert.match(why(r), /at the moment of launch/)
  assert.equal(c.status(), 'draft')
})

test('a permit cannot be forged, altered, reused elsewhere or kept', async (t) => {
  const c = await checkedCampaign(t)
  const good = issuePermit(c.receipt, KEY)!
  assert.match(why(await c.go({ permit: issuePermit(c.receipt, 'some other key')! })), /not issued by the gate/)
  assert.match(why(await c.go({ permit: { ...good, revision: 99 } })), /altered/)
  assert.match(why(await c.go({ permit: { ...good, signature: '' } })), /altered/)
  assert.match(why(await c.go({ contractDigest: digest(BRIEFS[1]) })), /different contract/)
  assert.match(why(await c.go({ permit: good, now: good.expiresAt + 1 })), /expired/)
  assert.equal(c.status(), 'draft')
})

test('blocked and held jobs get no permit', async (t) => {
  const { receipt } = await checkedCampaign(t)
  for (const decision of ['block', 'hold'] as const) assert.equal(issuePermit({ ...receipt, decision }, KEY), undefined)
})

test('refuses when the audience has grown past the approved range', async (t) => {
  const c = await checkedCampaign(t)
  const read = async () => { const s = await c.launcher.read(); return { ...s, campaigns: s.campaigns.map((x) => ({ ...x, audienceCount: 5000 })) } }
  assert.match(why(await c.go({ launcher: { ...c.launcher, read } })), /5000 people/)
})

test('a lost reply is looked up, never guessed', async (t) => {
  const c = await checkedCampaign(t)
  const lostAfter = await c.go({ launcher: { read: c.launcher.read, activate: async (id, rev) => { await c.launcher.activate(id, rev); throw new Error('timeout') } } })
  assert.deepEqual(lostAfter, { launched: true })
  const d = await checkedCampaign(t)
  const lostBefore = await d.go({ launcher: { read: d.launcher.read, activate: async () => { throw new Error('timeout') } } })
  assert.equal(lostBefore.launched, 'unknown')
})

test('the read credential cannot launch, and a launch must name a revision', async (t) => {
  const { p, id } = await checkedCampaign(t)
  const post = (headers: Record<string, string>) => fetch(`${p.url}/api/v1/campaigns/${id}/activate`, { method: 'POST', headers }).then((r) => r.status)
  assert.equal(await post({ authorization: `Bearer ${p.readToken}`, 'if-match': '"1"' }), 401)
  assert.equal(await post({ authorization: `Bearer ${p.launchToken}` }), 428)
  assert.equal(await post({ authorization: `Bearer ${p.launchToken}`, 'if-match': '"7"' }), 412)
})
