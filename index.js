/**
 * `@local/dsh-audit` — a 50-critic + 50-breaker audit swarm in one slash command.
 *
 * `/audit` builds a project profile, spawns every reviewer simultaneously as an
 * independent subagent (50 critics on the user-facing surface, 50 breakers on
 * logic and system), collects structured findings, writes durable reports, and
 * queues one fix turn to the main agent. Waves repeat until clean or the budget
 * ends. A reviewer that fails is retried with backoff until it succeeds or the
 * run stops — the roster is admitted up to a concurrency cap (default 100, all
 * at once) and a failed reviewer retries inside the same child (no respawn).
 */

import { randomUUID } from 'node:crypto'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import { aggregate, hasActionable, normalizeResults, renderWaveMarkdown, topFindings } from './lib/aggregate.js'
import { buildBreakers } from './lib/breakers.js'
import { buildCritics } from './lib/critics.js'
import { detectProfile } from './lib/profile.js'
import { inferSessionTarget } from './lib/session-target.js'
import { REVIEW_SCHEMA, renderFixPrompt, renderReviewPrompt } from './lib/prompt.js'
import { createRunDir, defaultReportRoot, writeManifest, writeSummary, writeWave } from './lib/reports.js'

export const name = 'audit'
export const inject = ['agents', 'commands', 'subagents', 'webServer']

const SOURCE_KIND = 'audit'
const MAX_MINUTES = 720
const MAX_REVIEWERS = 100
const HARD_AGENT_CAP = 2000
const USAGE = [
  'Usage: /audit [<time>] [focus] [--path <dir>] [--critics N] [--breakers N] [--concurrency N]',
  '       /audit status | /audit stop | /audit help',
  '',
  'Default roster: 10 critics (UI/UX) + 10 breakers (logic/system), spawned at once.',
  'Defaults to the project this session has been working on; --path overrides it.',
  'Without a time budget a clean wave ends the run; with a time budget waves continue until it.',
  'Time: 90s, 20m, 2h.  Omit it to run until a clean wave or /audit stop.  Focus is the remaining text:',
  '/audit 30m the payment flow --critics 20 --breakers 20',
].join('\n')

function freezeDeep(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const item of Object.values(value)) freezeDeep(item)
  }
  return value
}

function createAuditMessage(text, source) {
  return freezeDeep({
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text }],
    source,
  })
}

function positiveInt(value, fallback, max) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed < 0) return fallback
  return Math.min(max, Math.floor(parsed))
}

function formatDuration(ms) {
  const seconds = Math.max(0, Math.round(ms / 1000))
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const rest = seconds % 60
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, '0')}m`
  if (minutes > 0) return `${minutes}m ${String(rest).padStart(2, '0')}s`
  return `${rest}s`
}

/** Parse `/audit` arguments. */
export function parseAuditInput(rawInput) {
  const words = String(rawInput ?? '').trim().split(/\s+/).filter(Boolean)
  let minutes
  let critics
  let breakers
  let concurrency
  let target
  const focus = []
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index]
    if (word === '--critics' || word === '--breakers' || word === '--concurrency') {
      const value = Number(words[index + 1])
      if (Number.isFinite(value)) {
        if (word === '--critics') critics = value
        else if (word === '--breakers') breakers = value
        else concurrency = value
        index += 1
        continue
      }
    }
    if ((word === '--path' || word === '--target') && typeof words[index + 1] === 'string') {
      target = words[index + 1]
      index += 1
      continue
    }
    const pathFlag = /^--(path|target)=(.+)$/.exec(word)
    if (pathFlag) {
      target = pathFlag[2]
      continue
    }
    const flag = /^--(critics|breakers|concurrency)=(\d+)$/.exec(word)
    if (flag) {
      if (flag[1] === 'critics') critics = Number(flag[2])
      else if (flag[1] === 'breakers') breakers = Number(flag[2])
      else concurrency = Number(flag[2])
      continue
    }
    const time = /^(\d+(?:\.\d+)?)(s|sec|secs|m|min|mins|h|hr|hrs|hour|hours)$/i.exec(word)
    if (time && minutes === undefined) {
      const value = Number(time[1])
      const unit = time[2].toLowerCase()
      minutes = unit.startsWith('h') ? value * 60 : unit === 's' || unit.startsWith('sec') ? value / 60 : value
      continue
    }
    focus.push(word)
  }
  return { minutes, critics, breakers, concurrency, target, focus: focus.join(' ') }
}

export function apply(ctx, config) {
  const defaultCritics = positiveInt(config?.critics, 10, MAX_REVIEWERS)
  const defaultBreakers = positiveInt(config?.breakers, 10, MAX_REVIEWERS)
  const fixFindings = Math.max(1, Math.min(50, positiveInt(config?.fixFindings, 12, 50)))
  const provider = String(config?.provider ?? 'spawn')
  const reviewerMaxToolCalls = Math.max(3, Math.min(50, positiveInt(config?.reviewerMaxToolCalls, 12, 50)))
  const reportRoot = typeof config?.reportRoot === 'string' && config.reportRoot.length > 0 ? config.reportRoot : defaultReportRoot()
  const reviewerProvider = typeof config?.reviewerProvider === 'string' ? config.reviewerProvider : undefined
  const reviewerReasoningEffort = typeof config?.reviewerReasoningEffort === 'string' && config.reviewerReasoningEffort.length > 0 ? config.reviewerReasoningEffort : 'low'
  const reviewerModel = typeof config?.reviewerModel === 'string' ? config.reviewerModel : undefined
  const hardAgentCap = Math.max(100, Math.min(HARD_AGENT_CAP, positiveInt(config?.maxAgents, 0, HARD_AGENT_CAP) || HARD_AGENT_CAP))
  const defaultConcurrency = Math.max(1, Math.min(MAX_REVIEWERS, positiveInt(config?.concurrency, 10, MAX_REVIEWERS)))
  const startsPerMinute = Math.max(1, Math.min(6000, positiveInt(config?.rateLimitPerMinute, 30, 6000)))
  const startIntervalMs = Math.ceil(60_000 / startsPerMinute)

  /** @type {Map<string, any>} */
  const runs = new Map()
  /** @type {Map<string, any>} */
  const lastRuns = new Map()

  function warn(message) {
    try {
      ctx.logger?.warn?.(`audit: ${message}`)
    } catch {
      // diagnostics only
    }
  }

  function cwdOf(agent) {
    const cwd = agent?.session?.header?.cwd
    return typeof cwd === 'string' && cwd.length > 0 ? cwd : process.cwd()
  }

  function backoffMs(attempt) {
    const base = Math.min(120_000, 2000 * 2 ** Math.min(6, Math.max(0, attempt - 1)))
    return Math.round(base * (0.7 + Math.random() * 0.6))
  }

  function sleep(ms, signal) {
    return new Promise((resolve) => {
      if (signal?.aborted) return resolve()
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort)
        resolve()
      }, ms)
      timer.unref?.()
      const onAbort = () => {
        clearTimeout(timer)
        resolve()
      }
      signal?.addEventListener('abort', onAbort, { once: true })
    })
  }

  /** Space admissions/retries so 100 agents do not hit the provider in one burst. */
  async function pace(state, signal) {
    const now = Date.now()
    const at = Math.max(now, state.nextStartAt ?? 0)
    state.nextStartAt = at + startIntervalMs
    const wait = at - now
    if (wait > 0) await sleep(wait, signal)
  }

  /** Acquire one reviewer slot, waiting when the wave is at its concurrency cap. */
  function acquireSlot(state, signal) {
    if (!state.active || signal.aborted) return Promise.resolve(false)
    if (state.slots < state.concurrency) {
      state.slots += 1
      return Promise.resolve(true)
    }
    return new Promise((resolve) => {
      const waiter = (granted) => {
        signal.removeEventListener('abort', onAbort)
        resolve(granted)
      }
      const onAbort = () => {
        const index = state.slotWaiters.indexOf(waiter)
        if (index >= 0) state.slotWaiters.splice(index, 1)
        resolve(false)
      }
      signal.addEventListener('abort', onAbort, { once: true })
      state.slotWaiters.push(waiter)
    })
  }

  function releaseSlot(state) {
    state.slots = Math.max(0, state.slots - 1)
    const next = state.slotWaiters.shift()
    if (next !== undefined && state.active) {
      state.slots += 1
      next(true)
    }
  }

  /** Concatenate one message's text blocks. */
  function textOf(content) {
    if (!Array.isArray(content)) return ''
    let text = ''
    for (const block of content) {
      if (block !== null && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string') text += block.text
    }
    return text
  }

  /** Prompt sent to the SAME child when its previous answer was not usable. */
  function renderRetryPrompt(spec, error) {
    return `Your previous run for assignment ${spec.id} did not produce a valid result${error ? ` (${error})` : ''}. Retry the SAME assignment now, in this same session. Follow the original rules: read-only on the repository, scratch files only in your scratch directory, at most the original tool-call budget. Your final answer must be ONLY this JSON object with no prose:
{"id":"${spec.id}","family":"${spec.family}","verdict":"BROKEN|WEAK|OK","tried":"one line","findings":[{"severity":"BLOCKER|MAJOR|MINOR|NIT","title":"...","location":"path:line","evidence":"...","fix":"..."}]}`
  }

  /** Lenient structured extraction for a same-child follow-up answer. */
  function parseStructured(text, spec) {
    if (typeof text !== 'string' || text.trim() === '') return undefined
    const candidates = [text.trim()]
    const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)
    if (fence) candidates.push(fence[1].trim())
    const start = text.indexOf('{')
    const end = text.lastIndexOf('}')
    if (start >= 0 && end > start) candidates.push(text.slice(start, end + 1))
    for (const candidate of candidates) {
      try {
        const value = JSON.parse(candidate)
        if (value === null || typeof value !== 'object' || !Array.isArray(value.findings)) continue
        return {
          id: typeof value.id === 'string' ? value.id : spec.id,
          family: value.family === 'critic' || value.family === 'breaker' ? value.family : spec.family,
          verdict: ['BROKEN', 'WEAK', 'OK'].includes(value.verdict) ? value.verdict : 'WEAK',
          tried: typeof value.tried === 'string' ? value.tried : 'retried in the same subagent',
          findings: value.findings,
        }
      } catch {
        // try the next candidate
      }
    }
    return undefined
  }

  /** Spawn one reviewer, then keep the SAME child retrying until it answers. */
  async function runReviewer(state, spec, signal) {
    const slot = await acquireSlot(state, signal)
    if (!slot) return { spec, structured: undefined, error: state.lastError ?? 'stopped' }
    if (state.started >= hardAgentCap) {
      releaseSlot(state)
      state.lastError = `agent cap ${hardAgentCap} reached`
      return { spec, structured: undefined, error: state.lastError }
    }
    let activation
    while (activation === undefined && state.active && !signal.aborted) {
      try {
        await pace(state, signal)
        if (!state.active || signal.aborted) break
        activation = await ctx.subagents.startActivation({
          provider,
          label: `${spec.id} ${state.runId}`,
          delivery: 'caller',
          signal,
          request: {
            cwd: state.cwd,
            prompt: [{ type: 'text', text: spec.prompt }],
            parent: state.agent,
            outputSchema: REVIEW_SCHEMA,
            agentOptions: {
              reasoningEffort: reviewerReasoningEffort,
              ...(reviewerProvider === undefined ? {} : { provider: reviewerProvider }),
              ...(reviewerModel === undefined ? {} : { model: reviewerModel }),
            },
          },
        })
      } catch (error) {
        state.lastError = error instanceof Error ? error.message : String(error)
        state.revivals += 1
        await sleep(backoffMs(Math.max(1, state.revivals)), signal)
      }
    }
    if (activation === undefined) {
      releaseSlot(state)
      return { spec, structured: undefined, error: state.lastError ?? 'stopped' }
    }
    state.started += 1
    state.childIds.add(activation.childId)
    state.inFlight += 1
    try {
      let result
      try {
        result = await activation.result
      } catch (error) {
        state.lastError = error instanceof Error ? error.message : String(error)
      }
      if (result?.stopReason === 'completed' && result.structured !== undefined) {
        return { spec, structured: result.structured }
      }
      state.lastError = result?.diagnostic ?? result?.stopReason ?? state.lastError ?? 'reviewer failed'
      let attempt = 0
      while (state.active && !signal.aborted) {
        attempt += 1
        state.revivals += 1
        await sleep(backoffMs(attempt), signal)
        await pace(state, signal)
        if (!state.active || signal.aborted) break
        const settled = new Promise((resolve) => {
          state.childWaiters.set(activation.childId, resolve)
        })
        try {
          await ctx.subagents.sendMessage(
            state.agent,
            activation.childId,
            [{ type: 'text', text: renderRetryPrompt(spec, state.lastError) }],
            { signal },
          )
        } catch (error) {
          state.childWaiters.delete(activation.childId)
          state.lastError = error instanceof Error ? error.message : String(error)
          continue
        }
        const timeout = new Promise((resolve) => {
          const timer = setTimeout(resolve, 300_000)
          timer.unref?.()
        })
        const aborted = new Promise((resolve) => {
          if (signal.aborted) return resolve()
          signal.addEventListener('abort', resolve, { once: true })
        })
        await Promise.race([settled, timeout, aborted])
        state.childWaiters.delete(activation.childId)
        const parsed = parseStructured(state.childText.get(activation.childId), spec)
        if (parsed !== undefined) {
          return { spec, structured: parsed }
        }
        state.lastError = state.lastError ?? 'the child returned no valid JSON'
      }
      return { spec, structured: undefined, error: state.lastError ?? 'stopped' }
    } finally {
      state.inFlight = Math.max(0, state.inFlight - 1)
      state.childIds.delete(activation.childId)
      state.childText.delete(activation.childId)
      try {
        await activation.dispose()
      } catch {
        // already released
      }
      releaseSlot(state)
    }
  }

  /** Build the full assignment list for one wave. */
  function buildSpecs(state) {
    const shared = {
      focus: state.focus,
      profile: state.profile,
      cwd: state.cwd,
      scratchRoot: `${state.reportDir}/scratch`,
      maxToolCalls: reviewerMaxToolCalls,
      render: renderReviewPrompt,
    }
    return [
      ...buildCritics({ count: state.critics, ...shared }),
      ...buildBreakers({ count: state.breakers, ...shared }),
    ]
  }

  /** Run one wave: every reviewer starts at the same time. */
  async function runWave(state) {
    state.wave += 1
    const specs = buildSpecs(state)
    const controller = new AbortController()
    state.waveController = controller
    const startedAt = new Date()
    state.phase = 'reviewing'
    const results = await Promise.all(specs.map((spec) => runReviewer(state, spec, controller.signal)))
    state.waveController = undefined
    const rows = normalizeResults(results)
    const { findings, counts } = aggregate(rows)
    const missed = rows.filter((row) => row.verdict === 'MISSED').length
    state.missed = missed
    const finishedAt = new Date()
    const payload = {
      wave: state.wave,
      startedAt: startedAt.toISOString(),
      finishedAt: finishedAt.toISOString(),
      cwd: state.cwd,
      focus: state.focus,
      counts,
      missed,
      results: rows,
      findings,
      stats: { started: state.started, revivals: state.revivals, inFlight: state.inFlight },
    }
    try {
      await writeWave(
        state.reportDir,
        state.wave,
        payload,
        renderWaveMarkdown({ wave: state.wave, startedAt: payload.startedAt, finishedAt: payload.finishedAt, results: rows, findings, counts, cwd: state.cwd, focus: state.focus }),
      )
    } catch (error) {
      warn(`could not write wave report: ${error instanceof Error ? error.message : String(error)}`)
    }
    state.results = rows
    state.findings = findings
    state.counts = counts
    return { rows, findings, counts }
  }

  /** Queue one fix turn and wait for its turn to settle. */
  async function fixTurn(state, findings) {
    const prompt = renderFixPrompt({
      wave: state.wave,
      cwd: state.cwd,
      findings,
      checks: state.profile.testCommand ?? 'the project build/test commands',
      reportPath: `${state.reportDir}/wave-${state.wave}.md`,
    })
    state.turnHasFix = false
    state.turnHasHuman = false
    state.phase = 'fixing'
    const wait = new Promise((resolve) => {
      state.turnResolve = resolve
    })
    try {
      state.agent.followup(createAuditMessage(prompt, { kind: SOURCE_KIND, runId: state.runId, wave: state.wave }))
    } catch (error) {
      state.lastError = error instanceof Error ? error.message : String(error)
      state.turnResolve = undefined
      return false
    }
    await wait
    state.turnResolve = undefined
    if (state.deadlineHit) return false
    return state.active
  }

  /** Stop the run and write the summary. */
  async function finish(state, reason, detail) {
    if (!state.active) return
    state.active = false
    state.reason = reason
    state.detail = detail
    if (state.deadlineTimer !== undefined) {
      clearTimeout(state.deadlineTimer)
      state.deadlineTimer = undefined
    }
    state.waveController?.abort()
    for (const settle of state.childWaiters.values()) settle()
    state.childWaiters.clear()
    if (state.turnResolve !== undefined) {
      const resolve = state.turnResolve
      state.turnResolve = undefined
      resolve()
    }
    runs.delete(state.agent.id)
    lastRuns.set(state.agent.id, {
      reason,
      detail,
      waves: state.wave,
      started: state.started,
      revivals: state.revivals,
      counts: state.counts,
      findings: state.findings.slice(0, 40).map((f) => ({ severity: f.severity, title: f.title, location: f.location, family: f.family, id: f.id })),
      elapsedMs: Date.now() - state.startedAt,
      reportDir: state.reportDir,
      focus: state.focus,
    })
    try {
      await writeSummary(
        state.reportDir,
        {
          runId: state.runId,
          reason,
          detail,
          startedAt: new Date(state.startedAt).toISOString(),
          finishedAt: new Date().toISOString(),
          cwd: state.cwd,
          focus: state.focus,
          waves: state.wave,
          critics: state.critics,
          breakers: state.breakers,
          startedReviewers: state.started,
          missed: state.missed,
          revivals: state.revivals,
          counts: state.counts,
          findings: state.findings,
        },
        renderSummary(state, reason, detail),
      )
    } catch (error) {
      warn(`could not write summary: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  function renderSummary(state, reason, detail) {
    const lines = []
    lines.push(`# Audit summary`)
    lines.push('')
    lines.push(`- Project: ${state.cwd}`)
    if (state.focus) lines.push(`- Focus: ${state.focus}`)
    lines.push(`- Result: ${reason}${detail ? ` (${detail})` : ''}`)
    lines.push(`- Roster: ${state.critics} critics + ${state.breakers} breakers per wave, ${state.wave} wave(s)`)
    lines.push(`- Reviewers started: ${state.started} (${state.missed} missed, ${state.revivals} same-child retries)`)
    lines.push(`- Findings: ${state.counts.BLOCKER} blocker, ${state.counts.MAJOR} major, ${state.counts.MINOR} minor, ${state.counts.NIT} nit`)
    lines.push(`- Reports: ${state.reportDir}`)
    lines.push('')
    lines.push('## Open findings')
    lines.push('')
    if (state.findings.length === 0) {
      lines.push('_None._')
    } else {
      for (const finding of state.findings.slice(0, 50)) {
        lines.push(`- [${finding.severity}] ${finding.title} — ${finding.location} (${finding.id})`)
      }
    }
    lines.push('')
    return lines.join('\n')
  }

  function budgetStop(state) {
    if (state.deadlineHit) return 'time'
    if (state.deadline !== undefined && Date.now() >= state.deadline) return 'time'
    if (state.started >= hardAgentCap) return 'agent-cap'
    return undefined
  }

  /** The wave/fix loop. */
  async function drive(state) {
    let reason = 'clean'
    let detail
    try {
      for (;;) {
        if (!state.active) {
          reason = state.reason ?? 'stopped'
          break
        }
        const stop = budgetStop(state)
        if (stop !== undefined) {
          reason = stop
          break
        }
        const { rows, findings } = await runWave(state)
        if (state.deadlineHit) {
          reason = 'time'
          break
        }
        if (rows.length > 0 && rows.every((row) => row.verdict === 'MISSED')) {
          reason = 'no-results'
          break
        }
        if (!state.active) {
          reason = state.reason ?? 'stopped'
          break
        }
        if (!hasActionable(findings)) {
          if (!state.explicitBudget) {
            reason = 'clean'
            break
          }
          continue
        }
        const actionable = topFindings(findings, fixFindings)
        const continued = await fixTurn(state, actionable)
        if (!continued) {
          reason = state.deadlineHit ? 'time' : (state.reason ?? 'stopped')
          break
        }
      }
    } catch (error) {
      reason = 'error'
      detail = error instanceof Error ? error.message : String(error)
    } finally {
      await finish(state, reason, detail)
    }
  }

  /** Start one run for an agent. */
  function startRun(agent, parsed, minutes, critics, breakers, context) {
    const cwd = context?.cwd ?? cwdOf(agent)
    const profile = context?.profile ?? detectProfile(cwd)
    const runId = randomUUID().slice(0, 8)
    const startedAt = Date.now()
    const state = {
      agent,
      runId,
      startedAt,
      deadline: minutes === undefined ? undefined : startedAt + minutes * 60_000,
      focus: parsed.focus,
      cwd,
      profile,
      critics,
      breakers,
      explicitBudget: context?.explicitBudget === true,
      concurrency: Math.max(1, Math.min(critics + breakers, parsed.concurrency ?? defaultConcurrency)),
      slots: 0,
      slotWaiters: [],
      childIds: new Set(),
      childText: new Map(),
      childWaiters: new Map(),
      nextStartAt: 0,
      reportDir: undefined,
      active: true,
      stopping: false,
      phase: 'starting',
      wave: 0,
      started: 0,
      inFlight: 0,
      revivals: 0,
      results: [],
      findings: [],
      counts: { BLOCKER: 0, MAJOR: 0, MINOR: 0, NIT: 0 },
      waveController: undefined,
      deadlineTimer: undefined,
      turnHasFix: false,
      turnHasHuman: false,
      turnResolve: undefined,
      lastError: undefined,
      reason: undefined,
      detail: undefined,
      deadlineHit: false,
    }
    runs.set(agent.id, state)
    const total = critics + breakers
    if (state.deadline !== undefined) {
      state.deadlineTimer = setTimeout(() => {
        if (!state.active) return
        state.deadlineHit = true
        state.waveController?.abort()
        if (state.turnResolve !== undefined) {
          const resolve = state.turnResolve
          state.turnResolve = undefined
          resolve()
        }
      }, Math.max(0, state.deadline - startedAt))
      state.deadlineTimer.unref?.()
    }
    void (async () => {
      try {
        state.reportDir = await createRunDir({ root: reportRoot, sessionId: agent.id, runId })
        await writeManifest(state.reportDir, {
          runId,
          startedAt: new Date(startedAt).toISOString(),
          cwd,
          focus: parsed.focus,
          critics,
          breakers,
              profile,
        })
        await drive(state)
      } catch (error) {
        state.lastError = error instanceof Error ? error.message : String(error)
        await finish(state, 'error', state.lastError)
      }
    })()
    const effectiveConcurrency = Math.max(1, Math.min(critics + breakers, parsed.concurrency ?? defaultConcurrency))
    return [
      `Audit started · ${critics} critics + ${breakers} breakers, up to ${effectiveConcurrency} at a time, paced at ${startsPerMinute}/min`,
      `Target: ${state.cwd}${context?.inferred ? ' (inferred from this session)' : ''}`,
      minutes === undefined ? `Budget: no limit — runs until a clean wave or /audit stop` : `Budget: ${formatDuration(minutes * 60_000)} · report under ~/.dsh/audits`,
      ...(parsed.focus ? [`Focus: ${parsed.focus}`] : []),
      ...(effectiveConcurrency >= 50
        ? ['Warning: this admits 50+ reviewer sessions at once; the host ran out of memory at this level on 2026-12-07.']
        : []),
      `Reviewers retry in the same subagent until success or stop; /audit status · /audit stop`,
    ].join('\n')
  }

  function renderStatus(agent) {
    const state = runs.get(agent.id)
    if (state !== undefined && state.agent === agent) {
      const elapsed = Date.now() - state.startedAt
      const counts = state.counts
      return [
        'Audit running',
        `Wave: ${state.wave} · phase: ${state.phase}`,
        `Roster: ${state.critics} critics + ${state.breakers} breakers · ${state.concurrency} at a time`,
        `Reviewers: ${state.inFlight} in flight, ${state.started} started, ${state.missed ?? 0} missed, ${state.revivals} same-child retries`,
        `Findings: ${counts.BLOCKER} blocker · ${counts.MAJOR} major · ${counts.MINOR} minor · ${counts.NIT} nit`,
        state.deadline === undefined ? `Elapsed: ${formatDuration(elapsed)} · no time limit` : `Elapsed: ${formatDuration(elapsed)} / ${formatDuration(state.deadline - state.startedAt)}`,
        `Report: ${state.reportDir ?? '(preparing)'}`,
        '/audit stop to end the run',
      ].join('\n')
    }
    const last = lastRuns.get(agent.id)
    if (last === undefined) return `No audit has run in this session.\n\n${USAGE}`
    return [
      'No audit is running.',
      `Last audit: ${last.reason}${last.detail ? ` (${last.detail})` : ''} · ${last.waves} wave(s) · ${last.started} reviewers · ${last.revivals} same-child retries`,
      `Findings: ${last.counts.BLOCKER} blocker · ${last.counts.MAJOR} major · ${last.counts.MINOR} minor · ${last.counts.NIT} nit`,
      `Report: ${last.reportDir}`,
    ].join('\n')
  }

  async function execute(invocation) {
    const agent = invocation.agent
    const input = String(invocation.rawInput ?? '').trim()
    const word = input.toLowerCase()
    if (word === 'help') return { kind: 'success', text: `${USAGE}\n\nDefault concurrency: ${defaultConcurrency} · same-subagent retry until success` }
    if (word === 'status') return { kind: 'success', text: renderStatus(agent) }
    if (word === 'stop' || word === 'cancel') {
      const state = runs.get(agent.id)
      if (state === undefined || state.agent !== agent) return { kind: 'success', text: 'No audit is running.' }
      const waves = state.wave
      const started = state.started
      void finish(state, 'stop')
      return { kind: 'success', text: `Audit stopped after ${waves} wave(s) and ${started} reviewer starts. A fix turn already in progress may finish.` }
    }
    if (runs.has(agent.id)) {
      return { kind: 'error', text: `An audit is already running in this session.\n\n${renderStatus(agent)}` }
    }
    const parsed = parseAuditInput(input)
    const minutes = parsed.minutes
    if (minutes !== undefined && (!Number.isFinite(minutes) || minutes <= 0 || minutes > MAX_MINUTES)) {
      return { kind: 'error', text: `Time budget must be between 1s and ${MAX_MINUTES}m.\n\n${USAGE}` }
    }
    const critics = Math.max(0, Math.min(MAX_REVIEWERS, Math.floor(parsed.critics ?? defaultCritics)))
    const breakers = Math.max(0, Math.min(MAX_REVIEWERS, Math.floor(parsed.breakers ?? defaultBreakers)))
    if (critics + breakers === 0) return { kind: 'error', text: `The roster cannot be empty.\n\n${USAGE}` }
    const providers = ctx.subagents.list()
    if (!providers.includes(provider)) {
      return { kind: 'error', text: `Audit needs the "${provider}" subagent provider; available: ${providers.join(', ') || 'none'}.` }
    }
    const base = cwdOf(agent)
    let cwd = parsed.target === undefined || parsed.target === '' ? base : resolve(base, parsed.target)
    let targetStat
    try {
      targetStat = await stat(cwd)
    } catch {
      return { kind: 'error', text: `Audit target does not exist: ${cwd}` }
    }
    if (!targetStat.isDirectory()) return { kind: 'error', text: `Audit target is not a directory: ${cwd}` }
    let profile = detectProfile(cwd)
    let inferred = false
    if (profile.looksLikeWorkspace && (parsed.target === undefined || parsed.target === '')) {
      const candidate = await inferSessionTarget(agent.id, base)
      if (candidate !== undefined && candidate !== base) {
        const candidateProfile = detectProfile(candidate)
        if (!candidateProfile.looksLikeWorkspace) {
          cwd = candidate
          profile = candidateProfile
          inferred = true
        }
      }
    }
    if (profile.looksLikeWorkspace) {
      return {
        kind: 'error',
        text: `${cwd} looks like a workspace of ${profile.directoryCount} projects, not one project. Candidates: ${profile.directories.slice(0, 15).join(', ')}. I could not tell which one this session is working on; target one with --path <name> (for example /audit 30m --path bantay), or change the session working directory first.`,
      }
    }
    return { kind: 'success', text: startRun(agent, parsed, minutes, critics, breakers, { cwd, profile, inferred, explicitBudget: parsed.minutes !== undefined }) }
  }

  function onSessionEvent(session, event) {
    for (const run of runs.values()) {
      if (run.childIds.has(session.id)) {
        if (event.type === 'assistant/message') run.childText.set(session.id, textOf(event.data.message?.content))
        else if (event.type === 'turn/end') {
          const settle = run.childWaiters.get(session.id)
          if (settle !== undefined) {
            run.childWaiters.delete(session.id)
            settle()
          }
        }
        return
      }
    }
    const state = runs.get(session.id)
    if (state === undefined) return
    if (state.agent.session !== session) return
    switch (event.type) {
      case 'turn/start': {
        state.turnHasFix = false
        state.turnHasHuman = false
        return
      }
      case 'user/message': {
        const source = event.data.source
        if (source?.kind === SOURCE_KIND && source.runId === state.runId) state.turnHasFix = true
        else if (source?.kind === 'user' && typeof source.rpcId === 'string') state.turnHasHuman = true
        return
      }
      case 'turn/end': {
        const fix = state.turnHasFix
        const human = state.turnHasHuman
        state.turnHasFix = false
        state.turnHasHuman = false
        if (fix) {
          state.phase = 'reviewing'
          if (state.turnResolve !== undefined) {
            const resolve = state.turnResolve
            state.turnResolve = undefined
            resolve()
          }
          return
        }
        if (human) {
          void finish(state, 'user', 'a human prompt took over')
          if (state.turnResolve !== undefined) {
            const resolve = state.turnResolve
            state.turnResolve = undefined
            resolve()
          }
        }
        return
      }
      default:
        return
    }
  }

  function onDisposed({ agent }) {
    const state = runs.get(agent.id)
    if (state !== undefined) {
      state.active = false
      state.waveController?.abort()
      if (state.deadlineTimer !== undefined) clearTimeout(state.deadlineTimer)
      runs.delete(agent.id)
    }
    lastRuns.delete(agent.id)
  }

  /** Recover the newest on-disk summary after a plugin restart. */
  async function latestFromDisk(sessionId) {
    const dir = join(reportRoot, String(sessionId).replace(/[^a-zA-Z0-9._-]/g, '_'))
    let names
    try {
      names = await readdir(dir)
    } catch {
      return null
    }
    const runsOnDisk = []
    for (const name of names) {
      const summaryPath = join(dir, name, 'summary.json')
      const manifestPath = join(dir, name, 'manifest.json')
      const summaryStat = await stat(summaryPath).catch(() => undefined)
      const manifestStat = summaryStat ?? (await stat(manifestPath).catch(() => undefined))
      if (manifestStat === undefined) continue
      runsOnDisk.push([manifestStat.mtimeMs, name, summaryStat !== undefined])
    }
    runsOnDisk.sort((a, b) => b[0] - a[0])
    if (runsOnDisk.length === 0) return null
    const newestDir = join(dir, runsOnDisk[0][1])
    if (runsOnDisk[0][2] !== true) {
      return { reason: 'crashed', detail: 'the run ended before writing a wave report', waves: 0, started: 0, revivals: 0, counts: { BLOCKER: 0, MAJOR: 0, MINOR: 0, NIT: 0 }, findings: [], reportDir: newestDir, fromDisk: true }
    }
    try {
      const summary = JSON.parse(await readFile(join(newestDir, 'summary.json'), 'utf8'))
      return {
        reason: summary.reason,
        detail: summary.detail,
        waves: summary.waves,
        started: summary.startedReviewers,
        revivals: summary.revivals,
        counts: summary.counts,
        findings: (summary.findings ?? []).slice(0, 40),
        reportDir: join(dir, runsOnDisk[0][1]),
        focus: summary.focus,
        fromDisk: true,
      }
    } catch {
      return null
    }
  }

  /** Live or last-run snapshot for the in-session Audit view. */
  async function statusPayload(sessionId) {
    const state = runs.get(sessionId)
    if (state !== undefined) {
      return {
        running: state.active,
        sessionId,
        phase: state.phase,
        wave: state.wave,
          critics: state.critics,
        breakers: state.breakers,
        concurrency: state.concurrency,
        started: state.started,
        missed: state.missed,
        inFlight: state.inFlight,
        revivals: state.revivals,
        counts: state.counts,
        findings: state.findings.slice(0, 40),
        cwd: state.cwd,
        focus: state.focus,
        reportDir: state.reportDir,
        elapsedMs: Date.now() - state.startedAt,
        remainingMs: state.deadline === undefined ? null : Math.max(0, state.deadline - Date.now()),
        lastError: state.lastError,
      }
    }
    const last = lastRuns.get(sessionId) ?? (await latestFromDisk(sessionId))
    return { running: false, sessionId, last }
  }

  async function handleStatus(req, res) {
    if (req.method !== 'GET') {
      res.writeHead(405, { allow: 'GET', 'cache-control': 'no-store' })
      res.end()
      return
    }
    const url = new URL(req.url ?? '/audit/status', 'http://localhost')
    const sessionId = url.searchParams.get('session') ?? ''
    const payload = sessionId === '' ? { running: false, last: null } : await statusPayload(sessionId)
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(JSON.stringify(payload))
  }

  async function handleStop(req, res) {
    if (req.method !== 'POST') {
      res.writeHead(405, { allow: 'POST', 'cache-control': 'no-store' })
      res.end()
      return
    }
    const origin = req.headers.origin
    if (typeof origin === 'string' && origin !== '') {
      try {
        if (new URL(origin).host !== req.headers.host) {
          res.writeHead(403, { 'cache-control': 'no-store' })
          res.end()
          return
        }
      } catch {
        res.writeHead(403, { 'cache-control': 'no-store' })
        res.end()
        return
      }
    }
    let body = ''
    for await (const chunk of req) {
      body += chunk
      if (body.length > 4096) break
    }
    let sessionId = ''
    try {
      sessionId = String(JSON.parse(body || '{}').session ?? '')
    } catch {
      sessionId = ''
    }
    const state = runs.get(sessionId)
    if (state === undefined) {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      res.end(JSON.stringify({ ok: false, reason: 'no run' }))
      return
    }
    void finish(state, 'stop')
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(JSON.stringify({ ok: true }))
  }

  ctx.effect(() => {
    const offStatus = ctx.webServer.register({ kind: 'exact', path: '/audit/status', handler: handleStatus })
    const offStop = ctx.webServer.register({ kind: 'exact', path: '/audit/stop', handler: handleStop })
    return () => {
      offStatus()
      offStop()
    }
  }, 'audit: http routes')

  ctx.effect(() => {
    const disposers = [
      ctx.on('session/event', onSessionEvent),
      ctx.on('agent/disposed', onDisposed),
      ctx.commands.register({
        name: 'audit',
        description: 'Run 50 critics + 50 breakers in parallel and fix what they find until the project is clean',
        input: { hint: '[<time>] [focus] [--critics N] [--breakers N] | status | stop' },
        handler: (invocation) => {
          try {
            return execute(invocation)
          } catch (error) {
            warn(`command failed: ${error instanceof Error ? error.message : String(error)}`)
            return { kind: 'error', text: 'The audit command failed unexpectedly; see the Host log.' }
          }
        },
      }),
    ]
    return () => {
      for (const dispose of disposers) {
        try {
          dispose()
        } catch {
          // registration already gone
        }
      }
      for (const state of runs.values()) {
        state.active = false
        state.waveController?.abort()
        if (state.deadlineTimer !== undefined) clearTimeout(state.deadlineTimer)
      }
      runs.clear()
    }
  }, 'audit lifecycle')
}
