import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { z } from 'zod'

export interface Ask {
  model: string
  system: string
  text: string
  /** JPEG images, base64. */
  images?: string[]
}
export interface Answer<T> { value: T; costUsd: number; ms: number }

const TIMEOUT_MS = 90_000

/**
 * One structured answer from Claude through the local `claude` command, so no API key is
 * handled here. All tools, settings and MCP servers are off: the model sees only this message.
 */
export async function ask<S extends z.ZodType>(schema: S, req: Ask): Promise<Answer<z.infer<S>>> {
  const started = Date.now()
  const { $schema: _, ...jsonSchema } = z.toJSONSchema(schema) as Record<string, unknown>
  const content = [
    ...(req.images ?? []).map((data) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } })),
    { type: 'text', text: req.text },
  ]
  const child = spawn('claude', [
    '-p', '--model', req.model, '--system-prompt', req.system, '--json-schema', JSON.stringify(jsonSchema),
    '--tools', '', '--setting-sources', '', '--strict-mcp-config', '--no-session-persistence',
    '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
  ], { cwd: tmpdir(), stdio: ['pipe', 'pipe', 'pipe'], timeout: TIMEOUT_MS })

  let out = ''
  let err = ''
  child.stdout.on('data', (d) => (out += String(d)))
  child.stderr.on('data', (d) => (err += String(d)))
  child.stdin.on('error', () => {}) // the exit code below reports the real problem
  child.stdin.end(`${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`)
  const code = await new Promise<number | null>((ok, fail) => child.once('error', fail).once('close', ok))

  const result = out.split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>).find((m) => m.type === 'result')
  if (code !== 0 || !result || result.is_error) throw new Error(`claude failed (exit ${code}): ${err || String(result?.result ?? 'no result')}`.slice(0, 400))
  return { value: schema.parse(result.structured_output), costUsd: Number(result.total_cost_usd ?? 0), ms: Date.now() - started }
}
