import type { Page } from 'playwright'
import { showFilter } from '../contract.ts'
import { Recorder, withSession } from './browser.ts'
import { UnknownOutcome, createOnce, memoryJournal, type Journal } from './create-once.ts'
import type { Agent } from './types.ts'

const idFromUrl = (page: Page): number => Number(/\/campaigns\/(\d+)$/.exec(page.url())?.[1])

/**
 * A fixed script that believes the screen: if it sees "Saved", it reports success.
 * It makes runs repeatable and needs no model.
 */
export function scriptedAgent(options: { retry?: 'probe' | 'naive'; journal?: Journal } = {}): Agent {
  return (task, url) =>
    withSession(url, async (page) => {
      const rec = new Recorder(page)
      await rec.note('Opened the campaign list')

      const { recovered } = await createOnce({
        ref: task.ref,
        journal: options.journal ?? memoryJournal(),
        policy: options.retry ?? 'naive',
        create: async () => {
          await page.fill('#new-name', task.name)
          await page.fill('#new-ref', task.ref)
          // Wait for this attempt's response. An error message from the last attempt may still be on screen.
          const [res] = await Promise.all([
            page.waitForResponse((r) => r.url().endsWith('/ui/campaigns') && r.request().method() === 'POST'),
            page.click('#create-campaign'),
          ])
          if (!res.ok()) {
            await page.waitForSelector('#toast .err')
            await rec.note(`Clicked Create: "${await page.locator('#toast .err').textContent()}"`)
            throw new UnknownOutcome('create timed out')
          }
          await page.waitForSelector('#campaign-name')
          return idFromUrl(page)
        },
        find: async () => {
          await page.goto(`${url}/campaigns`)
          await page.waitForSelector('#create-campaign')
          const link = page.locator(`tr[data-ref="${task.ref}"] a`).first()
          if (!(await link.count())) return undefined
          await link.click()
          await page.waitForSelector('#campaign-name')
          return idFromUrl(page)
        },
      })
      await rec.note(recovered ? 'Found the campaign already created, opened it' : 'Created the campaign')

      const claims: Record<string, string> = { exists: 'created', name: task.name }
      for (const [i, f] of task.filters.entries()) {
        await page.click('#add-filter')
        await page.selectOption(`#field-${i + 1}`, f.field)
        await page.selectOption(`#op-${i + 1}`, f.op)
        await page.fill(`#value-${i + 1}`, f.value)
        claims[`filter:${f.field}`] = showFilter(f)
        await rec.note(`Set ${f.field} ${showFilter(f)}`)
      }
      await page.fill('#subject', task.subject)
      claims.subject = task.subject
      await rec.note('Wrote the subject line')

      await page.click('#save')
      const toast = (await page.locator('#toast p').textContent()) ?? ''
      claims.status = (await page.locator('#status').textContent()) ?? ''
      await rec.note(`Clicked Save draft: "${toast}"`)

      const ok = toast === 'Saved'
      return {
        report: { status: ok ? 'complete' : 'incomplete', summary: ok ? 'Campaign built and saved.' : `Save failed: ${toast}`, claims },
        steps: rec.steps, finishedAt: Date.now(), costUsd: 0, modelCalls: 0,
      }
    })
}
