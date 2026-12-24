import { createHmac, timingSafeEqual } from 'node:crypto'
import { canonicalJson, type Contract } from '../contract.ts'
import type { Receipt } from './gate.ts'
import type { ApiCampaign, ApiSnapshot } from './readers.ts'

/** Permission to launch one campaign in exactly the state that was checked. */
export interface Permit {
  campaignId: number
  revision: number
  contractDigest: string
  /** Milliseconds since 1970. */
  expiresAt: number
  /** Made with a key the agent does not have. */
  signature: string
}
export type LaunchResult = { launched: true } | { launched: false; why: string } | { launched: 'unknown'; why: string }

export interface Launcher {
  read(): Promise<ApiSnapshot>
  /** Must do nothing and return false if the campaign is no longer at `revision`. */
  activate(id: number, revision: number): Promise<boolean>
}

const sign = (p: Omit<Permit, 'signature'>, key: string): string => createHmac('sha256', key).update(canonicalJson(p)).digest('hex')

/** Only a released job gets a permit. */
export function issuePermit(receipt: Receipt, key: string, validMs = 15 * 60_000, now = Date.now()): Permit | undefined {
  if (receipt.decision !== 'release' || !receipt.target) return undefined
  const body = { campaignId: receipt.target.id, revision: receipt.target.revision, contractDigest: receipt.contractDigest, expiresAt: now + validMs }
  return { ...body, signature: sign(body, key) }
}

function validSignature({ signature, ...body }: Permit, key: string): boolean {
  const a = Buffer.from(signature, 'hex')
  const b = Buffer.from(sign(body, key), 'hex')
  return a.length === b.length && timingSafeEqual(a, b)
}

/**
 * Launches a checked campaign, or refuses if anything about it changed since the check.
 * Reading again gives a clear reason. It cannot close the gap alone, because an edit can still
 * land between that reading and the launch, so the platform also compares the revision itself.
 */
export async function launch(o: { permit: Permit; contract: Contract; contractDigest: string; key: string; launcher: Launcher; now?: number }): Promise<LaunchResult> {
  const { permit, contract, launcher } = o
  const refuse = (why: string): LaunchResult => ({ launched: false, why })
  if (!validSignature(permit, o.key)) return refuse('The permit was not issued by the gate, or was altered.')
  if (permit.contractDigest !== o.contractDigest) return refuse('The permit is for a different contract.')
  if ((o.now ?? Date.now()) > permit.expiresAt) return refuse('The permit has expired. Check the campaign again.')

  const find = async (): Promise<ApiCampaign | undefined> => (await launcher.read()).campaigns.find((c) => c.id === permit.campaignId)
  const now = await find()
  if (!now) return refuse('The campaign no longer exists.')
  if (now.status === 'active') return refuse('The campaign is already live.')
  if (now.revision !== permit.revision) return refuse(`${now.updatedBy} changed the campaign after it was checked.`)
  // People come and go without the campaign changing, so the audience needs its own look.
  if (now.audienceCount < contract.audience.min || now.audienceCount > contract.audience.max)
    return refuse(`It would now reach ${now.audienceCount} people; ${contract.audience.min} to ${contract.audience.max} were approved.`)

  let accepted: boolean | undefined
  try { accepted = await launcher.activate(permit.campaignId, permit.revision) } catch { /* no answer: find out below */ }
  if (accepted === false) return refuse('The campaign changed at the moment of launch, so the platform refused.')

  // "Launched" is a claim too.
  const after = await find().catch(() => undefined)
  if (after?.status === 'active' && after.revision === permit.revision + 1) return { launched: true }
  return { launched: 'unknown', why: 'The launch was sent and could not be confirmed. Look before trying again.' }
}

/** Talks to the simulated platform. The launch credential is separate from the read one, and the agent has neither. */
export function platformLauncher(url: string, launchToken: string, read: () => Promise<ApiSnapshot>): Launcher {
  return {
    read,
    async activate(id, revision) {
      const res = await fetch(`${url}/api/v1/campaigns/${id}/activate`, {
        method: 'POST', headers: { authorization: `Bearer ${launchToken}`, 'if-match': `"${revision}"` }, signal: AbortSignal.timeout(5_000),
      })
      if (res.status === 412) return false
      if (!res.ok) throw new Error(`launch returned ${res.status}`)
      return true
    },
  }
}
