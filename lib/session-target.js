/**
 * Infer the project a session has actually been working on.
 *
 * `/audit` targets the session's working directory. When that directory is a
 * workspace of several projects (no git root, no manifest), the session itself
 * knows which child it touched: every tool call carries paths under the
 * workspace. This module reads the session's persisted log, counts the first
 * path segment after the workspace root, and returns the dominant child when it
 * is clearly ahead. No inference is better than a wrong one: ambiguous counts
 * return undefined so the command can list candidates instead.
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'

/** Build the session-store directory slug for a workspace path. */
function workspaceSlug(cwd) {
  const trimmed = cwd.replace(/^\/+|\/+$/g, '').replace(/\//g, '-')
  return `--${trimmed}--`
}

/** Locate the persisted session log for one session id. */
function sessionLogPath(sessionId, cwd) {
  const base = join(homedir(), '.dsh', 'sessions', workspaceSlug(cwd))
  const id = String(sessionId)
  const dirName = id.startsWith('session-') ? id : `session-${id}`
  const candidates = [join(base, dirName, 'session.v4.jsonl.zstd'), join(base, id, 'session.v4.jsonl.zstd')]
  return candidates.find((path) => existsSync(path))
}

/**
 * Return the dominant child directory of `cwd` referenced by the session's tool
 * calls, when one child is clearly ahead.
 * @param {string} sessionId - agent/session id.
 * @param {string} cwd - the session working directory.
 * @returns {string|undefined} absolute child path, or undefined when ambiguous.
 */

const GENERIC_TOKENS = new Set(['the', 'and', 'for', 'with', 'from', 'this', 'that', 'app', 'project', 'tool', 'tools', 'new', 'old', 'test', 'tests', 'ts', 'js', 'py', 'md', 'ui', 'web', 'file', 'files'])

/** Fallback: match a child directory name against the session title/first message. */
function matchByName(cwd, text) {
  const haystack = new Set(String(text).toLowerCase().split(/[^a-z0-9]+/).filter((token) => token.length > 2 && !GENERIC_TOKENS.has(token)))
  if (haystack.size === 0) return undefined
  let entries
  try {
    entries = readdirSync(cwd, { withFileTypes: true })
  } catch {
    return undefined
  }
  const scored = []
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === 'node_modules') continue
    const tokens = entry.name.toLowerCase().split(/[^a-z0-9]+/).filter((token) => token.length > 2 && !GENERIC_TOKENS.has(token))
    if (tokens.length === 0) continue
    const score = tokens.filter((token) => haystack.has(token)).length
    if (score > 0) scored.push([entry.name, score])
  }
  scored.sort((a, b) => b[1] - a[1])
  if (scored.length === 0) return undefined
  const [name, score] = scored[0]
  const second = scored[1]?.[1] ?? 0
  if (score < 2 || score < second * 2) return undefined
  return resolve(cwd, name)
}

export async function inferSessionTarget(sessionId, cwd) {
  if (typeof cwd !== 'string' || cwd.length === 0) return undefined
  let file
  try {
    file = sessionLogPath(sessionId, cwd)
  } catch {
    return undefined
  }
  if (file === undefined) return undefined
  let text
  for (let attempt = 0; attempt < 3 && text === undefined; attempt += 1) {
    try {
      text = zstdDecompressSync(readFileSync(file)).toString('utf8')
    } catch {
      // A live session log can end in a partially written frame; retry shortly.
      await new Promise((resolve) => setTimeout(resolve, 150))
    }
  }
  if (text === undefined) return undefined
  const prefix = cwd.endsWith('/') ? cwd : `${cwd}/`
  const counts = new Map()
  let title = ''
  let firstUser = ''
  for (const line of text.split('\n')) {
    if (line.length === 0) continue
    let event
    try {
      event = JSON.parse(line)
    } catch {
      continue
    }
    if (event.type === 'session/title' && typeof event.data?.title === 'string') {
      if (title === '') title = event.data.title
      continue
    }
    if (event.type === 'user/message' && firstUser === '' && event.data?.source?.kind !== 'audit') {
      const blocks = Array.isArray(event.data?.content) ? event.data.content : []
      const block = blocks.find((item) => item !== null && typeof item === 'object' && item.type === 'text')
      if (typeof block?.text === 'string' && block.text.length > 20) firstUser = block.text
      continue
    }
    if (event.type === 'working-directory/change') {
      const changed = String(event.data?.cwd ?? '')
      if (changed.startsWith(prefix)) {
        const segment = changed.slice(prefix.length).split('/')[0]
        if (segment.length > 0) counts.set(segment, (counts.get(segment) ?? 0) + 3)
      }
      continue
    }
    if (event.type !== 'tool/call') continue
    const args = String(event.data?.arguments ?? '')
    let index = 0
    while ((index = args.indexOf(prefix, index)) >= 0) {
      const rest = args.slice(index + prefix.length)
      const segment = rest.split(/[^A-Za-z0-9._-]/)[0]
      if (segment.length > 0 && segment !== '.' && segment !== '..' && !segment.startsWith('.')) {
        counts.set(segment, (counts.get(segment) ?? 0) + 1)
      }
      index += prefix.length
    }
  }
  if (counts.size === 0) {
    return matchByName(cwd, `${title}\n${firstUser}`)
  }
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1])
  const [name, count] = sorted[0]
  const total = sorted.reduce((sum, entry) => sum + entry[1], 0)
  if (count < 3 || count / total < 0.5) return undefined
  const target = resolve(cwd, name)
  return existsSync(target) ? target : undefined
}
