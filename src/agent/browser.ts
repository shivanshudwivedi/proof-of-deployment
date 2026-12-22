import { chromium, type Browser, type Page } from 'playwright'
import type { Step } from './types.ts'

let shared: Promise<Browser> | undefined
export const browser = (): Promise<Browser> => (shared ??= chromium.launch())
export async function closeBrowser(): Promise<void> {
  const b = shared
  shared = undefined
  await (await b)?.close()
}

export const shoot = async (page: Page): Promise<string> =>
  (await page.screenshot({ type: 'jpeg', quality: 70 })).toString('base64')

/** Runs `fn` in a signed-in session that shares nothing with any other session. */
export async function withSession<T>(url: string, fn: (page: Page) => Promise<T>): Promise<T> {
  const context = await (await browser()).newContext({ viewport: { width: 1000, height: 760 } })
  context.setDefaultTimeout(5_000)
  try {
    const page = await context.newPage()
    await page.goto(`${url}/campaigns`)
    await page.click('#sign-in')
    await page.waitForSelector('#create-campaign')
    return await fn(page)
  } finally {
    await context.close()
  }
}

export class Recorder {
  readonly steps: Step[] = []
  constructor(private page: Page) {}
  async note(label: string): Promise<void> {
    this.steps.push({ label, shot: await shoot(this.page) })
  }
}
