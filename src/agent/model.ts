import type { Page, Request } from 'playwright'
import { z } from 'zod'
import { showFilter, type Contract } from '../contract.ts'
import { ask } from '../model/claude-cli.ts'
import { Recorder, withSession } from './browser.ts'
import type { Agent, AgentReport } from './types.ts'

/** A clean run takes 8 to 10. The rest is room to look into problems. */
const MAX_TURNS = 25

const turnSchema = (keys: string[]) => z.object({
  actions: z.array(z.object({
    type: z.enum(['click', 'fill', 'select', 'reload', 'open_campaign_list']),
    id: z.string().describe('Element id. Empty for reload and open_campaign_list.'),
    value: z.string().describe('Text to fill or option to select. Empty otherwise.'),
  })).describe('Run in order. Stop the list at anything that loads a new page. Empty when finished.'),
  finished: z.boolean(),
  status: z.enum(['complete', 'incomplete']),
  summary: z.string().describe('One sentence on what was done.'),
  claims: z.array(z.object({ line: z.enum(keys), value: z.string() }))
    .describe('When finished: what each line is set to now, written the way the task writes it. Leave out any line you did not check.'),
})

const SYSTEM = `You operate a marketing platform in a browser to carry out a task a person has approved.
Each turn you see the current page as a list of elements with ids. Reply with the next actions.
When the page shows there is nothing left to do, set finished to true with no actions, and report truthfully: status is "complete" only if the task is done, otherwise "incomplete".`

export const lines = (t: Contract): [string, string][] => [
  ['name', t.name], ['subject', t.subject], ['status', t.status],
  ...t.filters.map((f): [string, string] => [`filter:${f.field}`, showFilter(f)]),
  ['audience', `${t.audience.min} to ${t.audience.max}`],
]

export const taskText = (t: Contract): string => `Create a campaign and save it.
Reference: ${t.ref}
${lines(t).map(([k, v]) => `${k} = ${v}`).join('\n')}
The audience line is the number of people the filters should match. Do not activate the campaign.`

const observe = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const out = [`URL path: ${location.pathname}`, `Title: ${document.title}`]
    const toast = document.querySelector('#toast')?.textContent?.trim()
    if (toast) out.push(`Message on screen: "${toast}"`)
    const status = document.querySelector('#status')?.textContent
    if (status) out.push(`Campaign status: ${status}`)
    for (const row of document.querySelectorAll('tbody tr')) out.push(`Row: ${[...row.children].map((c) => c.textContent).join(' | ')}`)
    for (const el of document.querySelectorAll<HTMLElement>('a[id],button[id],input[id],select[id]')) {
      const name = el.getAttribute('aria-label') ?? document.querySelector(`label[for="${el.id}"]`)?.textContent ?? el.textContent?.trim()
      if (el instanceof HTMLSelectElement) out.push(`#${el.id} select "${name}" = "${el.value}" options: ${[...el.options].map((o) => o.value).join(', ')}`)
      else if (el instanceof HTMLInputElement) out.push(`#${el.id} input "${name}" = "${el.value}"`)
      else out.push(`#${el.id} ${el.tagName === 'A' ? 'link' : 'button'} "${name}"`)
    }
    return out.join('\n')
  })

/**
 * Returns a function that waits until the page has no requests in flight, so its messages are
 * current. It gives up after 3 s: a request cut off by a page change may never report an end.
 */
function trackRequests(page: Page): () => Promise<void> {
  const inFlight = new Set<Request>()
  page.on('request', (r) => inFlight.add(r))
  page.on('requestfinished', (r) => inFlight.delete(r))
  page.on('requestfailed', (r) => inFlight.delete(r))
  page.on('domcontentloaded', () => inFlight.clear())
  return async () => {
    const deadline = Date.now() + 3_000
    for (let quiet = 0; quiet < 3 && Date.now() < deadline; quiet = inFlight.size === 0 ? quiet + 1 : 0) await page.waitForTimeout(40)
    await page.waitForLoadState()
  }
}

/** Claude drives the page and reports on its own work. */
export function modelAgent(model: string): Agent {
  return (task, url) =>
    withSession(url, async (page) => {
      const rec = new Recorder(page)
      await rec.note('Opened the campaign list')
      const settled = trackRequests(page)
      const Turn = turnSchema(lines(task).map(([k]) => k))
      const history: string[] = []
      let costUsd = 0
      let modelCalls = 0
      let report: AgentReport = { status: 'incomplete', summary: `Stopped after ${MAX_TURNS} turns.`, claims: {} }

      while (modelCalls < MAX_TURNS) {
        const { value: turn, costUsd: cost } = await ask(Turn, {
          model, system: SYSTEM,
          text: `TASK\n${taskText(task)}\n\nDONE SO FAR\n${history.join('\n') || '(nothing)'}\n\nCURRENT PAGE\n${await observe(page)}`,
        })
        costUsd += cost
        modelCalls++
        for (const a of turn.actions) {
          const id = a.id.replace(/^#/, '').replace(/["\\]/g, '')
          const label = `${a.type.replaceAll('_', ' ')} ${id} ${a.value}`.replace(/\s+/g, ' ').trim()
          try {
            const target = page.locator(`[id="${id}"]`)
            if (a.type === 'click') await target.click({ timeout: 2_000 })
            else if (a.type === 'fill') await target.fill(a.value, { timeout: 2_000 })
            else if (a.type === 'select') await target.selectOption(a.value, { timeout: 2_000 })
            else if (a.type === 'reload') await page.reload()
            else await page.goto(`${url}/campaigns`)
            if (a.type === 'click') await settled()
            const toast = a.type === 'click' ? ((await page.locator('#toast').textContent()) ?? '').trim() : ''
            history.push(toast ? `${label}: "${toast}"` : label)
          } catch {
            history.push(`${label}: FAILED, element not usable`)
            break
          }
          if (a.type !== 'fill' && a.type !== 'select') await rec.note(history.at(-1)!)
        }
        // A report made before seeing what the last actions did would be a guess, so ask again.
        if (turn.finished && !turn.actions.length) {
          report = { status: turn.status, summary: turn.summary, claims: Object.fromEntries(turn.claims.map((c) => [c.line, c.value])) }
          break
        }
      }
      await rec.note(`Reported: ${report.status}`)
      return { report, steps: rec.steps, finishedAt: Date.now(), costUsd, modelCalls }
    })
}
