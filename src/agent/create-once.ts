import { appendFileSync, existsSync, readFileSync } from 'node:fs'

/** Thrown when a create may or may not have happened: a timeout, a dropped connection, a crash. */
export class UnknownOutcome extends Error {
  override name = 'UnknownOutcome'
}

export interface JournalEntry {
  ref: string
  state: 'intended' | 'created'
  id?: number
}
export interface Journal {
  append(entry: JournalEntry): void
  last(ref: string): JournalEntry | undefined
}

export function memoryJournal(): Journal {
  const entries: JournalEntry[] = []
  return { append: (e) => void entries.push(e), last: (ref) => entries.findLast((e) => e.ref === ref) }
}

/** Survives a killed worker. A torn final line, from dying mid-write, is ignored. */
export function fileJournal(path: string): Journal {
  return {
    append: (e) => appendFileSync(path, `${JSON.stringify(e)}\n`, { flush: true }),
    last(ref) {
      if (!existsSync(path)) return undefined
      return readFileSync(path, 'utf8').split('\n').flatMap((line): JournalEntry[] => {
        try { return line ? [JSON.parse(line) as JournalEntry] : [] } catch { return [] }
      }).findLast((e) => e.ref === ref)
    },
  }
}

export interface CreateOnceOptions {
  ref: string
  journal: Journal
  /** `probe` looks for the object before trying again. `naive` just tries again. */
  policy: 'probe' | 'naive'
  create: () => Promise<number>
  /** Looks the object up by `ref`. Must throw if it cannot look, never return undefined. */
  find: () => Promise<number | undefined>
  maxAttempts?: number
}

/**
 * Creates an object without duplicating it when the outcome of an attempt is unknown.
 * The intent is written down before the attempt, so a restarted worker also knows to look first.
 */
export async function createOnce(o: CreateOnceOptions): Promise<{ id: number; attempts: number; recovered: boolean }> {
  const previous = o.journal.last(o.ref)
  if (previous?.state === 'created' && previous.id !== undefined) return { id: previous.id, attempts: 0, recovered: true }

  let inDoubt = previous?.state === 'intended'
  for (let attempts = 0; attempts < (o.maxAttempts ?? 3); ) {
    if (inDoubt && o.policy === 'probe') {
      const id = await o.find()
      if (id !== undefined) {
        o.journal.append({ ref: o.ref, state: 'created', id })
        return { id, attempts, recovered: true }
      }
    }
    o.journal.append({ ref: o.ref, state: 'intended' })
    attempts++
    try {
      const id = await o.create()
      o.journal.append({ ref: o.ref, state: 'created', id })
      return { id, attempts, recovered: false }
    } catch (err) {
      if (!(err instanceof UnknownOutcome)) throw err
      inDoubt = true
    }
  }
  throw new UnknownOutcome(`gave up creating ${o.ref}: outcome still unknown`)
}
