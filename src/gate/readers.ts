import { shoot, withSession } from '../agent/browser.ts'
import { FilterSchema, StatusValue, type Filter, type Status } from '../contract.ts'

/** One campaign as the read API reports it. */
export interface ApiCampaign {
  id: number
  /** Goes up by one with every change, whoever makes it. */
  revision: number
  ref: string
  name: string
  status: Status
  subject: string
  filters: Filter[]
  audienceCount: number
  updatedBy: string
}
export interface ApiSnapshot {
  /** Server time the data was current. The gate rejects anything older than the agent's last action. */
  asOf: number
  campaigns: ApiCampaign[]
}

/** What a person would see on opening the campaign in a new session. */
export interface ScreenView {
  matches: number
  name: string
  status: Status
  subject: string
  filters: Filter[]
  shot: string
}
export interface Readers {
  api(): Promise<ApiSnapshot>
  screen(ref: string): Promise<ScreenView | undefined>
}

export function platformReaders(url: string, readToken: string): Readers {
  return {
    async api() {
      const res = await fetch(`${url}/api/v1/campaigns`, { headers: { authorization: `Bearer ${readToken}` }, signal: AbortSignal.timeout(2_000) })
      if (!res.ok) throw new Error(`read API returned ${res.status}`)
      return (await res.json()) as ApiSnapshot
    },
    screen: (ref) =>
      withSession(url, async (page) => {
        const rows = page.locator(`tr[data-ref="${ref}"] a`)
        const matches = await rows.count()
        if (!matches) return undefined
        await rows.last().click()
        await page.waitForSelector('#campaign-name')
        const seen = await page.evaluate(() => ({
          name: document.querySelector('#campaign-name')!.textContent,
          status: document.querySelector('#status')!.textContent,
          subject: document.querySelector<HTMLInputElement>('#subject')!.value,
          filters: [...document.querySelectorAll('#filters .row')].map((r) => {
            const [field, op] = r.querySelectorAll('select')
            return { field: field!.value, op: op!.value, value: r.querySelector('input')!.value }
          }),
        }))
        return {
          matches, name: seen.name ?? '', subject: seen.subject, status: StatusValue.parse(seen.status),
          filters: FilterSchema.array().parse(seen.filters), shot: await shoot(page),
        }
      }),
  }
}
