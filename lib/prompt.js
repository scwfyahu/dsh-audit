/** Structured reviewer output schema (object-rooted, engine/subagent subset). */
export const REVIEW_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'family', 'verdict', 'findings'],
  properties: {
    id: { type: 'string' },
    family: { type: 'string', enum: ['critic', 'breaker'] },
    verdict: { type: 'string', enum: ['BROKEN', 'WEAK', 'OK'] },
    tried: { type: 'string' },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['severity', 'title', 'location', 'evidence', 'fix'],
        properties: {
          severity: { type: 'string', enum: ['BLOCKER', 'MAJOR', 'MINOR', 'NIT'] },
          title: { type: 'string' },
          location: { type: 'string' },
          evidence: { type: 'string' },
          comparison: { type: 'string' },
          fix: { type: 'string' },
        },
      },
    },
  },
}

/** One-line project profile, used only for breakers. */
export function renderProfile(profile) {
  const parts = []
  parts.push(`languages: ${profile.languages.length > 0 ? profile.languages.join(', ') : 'unknown'}`)
  parts.push(`manifests: ${profile.manifests.length > 0 ? profile.manifests.join(', ') : 'none detected'}`)
  parts.push(`test command: ${profile.testCommand ?? 'none detected'}`)
  parts.push(`docs: ${profile.docs.length > 0 ? profile.docs.join(', ') : 'none detected'}`)
  parts.push(`git repo: ${profile.isGit ? 'yes' : 'no'}`)
  parts.push(`visual frontend: ${profile.hasUi ? 'yes' : 'no'}`)
  if (profile.notes.length > 0) parts.push(`notes: ${profile.notes.join('; ')}`)
  return parts.join('\n')
}

/** Reviewer prompt for one assignment: critics are blind, breakers get context. */
export function renderReviewPrompt({
  id,
  family,
  familyLabel,
  angle,
  mission,
  focus,
  profile,
  cwd,
  scratch,
  maxToolCalls,
  noUi,
}) {
  const honesty = family === 'critic'
    ? 'Be adversarial and unreasonably negative, but cite what you actually saw (file:line, command output, or exact UI text). Never invent a quote or a file:line.'
    : 'Be adversarial but honest. Every finding needs a file:line or a pasted command output. If the artifact survives, say so; inventing a flaw is worse than finding none.'
  const rules = `RULES
- READ-ONLY on the target: never edit, create, delete or move files in the workspace; never run git commit/push/checkout/reset/stash/clean.
- You may run any programs the target includes and read anything. Put every scratch file under ${scratch} (mkdir -p it first) and redirect program output there.
- Run commands from the workspace root.
- Time-box: at most ${maxToolCalls} tool calls. Be surgical.
- ${honesty}
- No LLM API calls of your own.`

  const deliverable = `DELIVERABLE
Your final answer must be ONLY this JSON object and nothing else:
{
  "id": "${id}",
  "family": "${family}",
  "verdict": "BROKEN | WEAK | OK",
  "tried": "one line on what you attempted",
  "findings": [
    {
      "severity": "BLOCKER | MAJOR | MINOR | NIT",
      "title": "one-line claim",
      "location": "path:line, a quoted passage, or the command/step",
      "evidence": "exact quote, passage, or command output, at most 3 lines",
      "comparison": "the reference product and the specific thing it does better",
      "fix": "one concrete fix"
    }
  ]
}
BROKEN means a user would hit a serious flaw or a rule/safety issue; WEAK means defensible but exploitable or rough; OK means the attack failed. Use an empty findings array for OK. Critics: every finding carries a real reference product in "comparison"; breakers use it where a superior tool exists.${family === 'critic' ? ' Critics: default to WEAK or BROKEN; OK only after a genuine failed attack, and an empty findings array is the exception, not the norm.' : ''}`

  if (family === 'critic') {
    return `You are an external critic. You did not build this and you owe it nothing. The target is your working directory; inspect it yourself.
${focus ? `
FOCUS: ${focus}` : ''}

STANCE
Harsh, expert, unsentimental. Assume it is bad until proven otherwise; no benefit of the doubt, no praise, no softening. Treat every rough edge as a defect. At least three findings unless the surface is genuinely empty; when in doubt, mark it down. Default to WEAK or BROKEN; OK only if a real attack fails.
Judge whatever surface a user actually touches, against the best product of its kind.

COMPARE
Every finding names a better product of the same kind and the specific thing it does better than this one.

RULES
Read-only. Write scratch files only in a temporary directory you create outside the target. At most twelve tool calls. Cite a file:line, quoted passage or observed behavior; never invent one. No LLM calls.

OUTPUT
Only this JSON:
{"id":"...","family":"critic","verdict":"BROKEN|WEAK|OK","tried":"one line","findings":[{"severity":"BLOCKER|MAJOR|MINOR|NIT","title":"one line","location":"path:line, quoted passage, or step","evidence":"exact observation, at most 3 lines","comparison":"better product and what it does better","fix":"one concrete fix"}]}
BROKEN = a user would hit a serious flaw; WEAK = rough or exploitable; OK = the attack failed. Report only what you can point at.`
  }
  return `You are ${id}, a ${familyLabel} on an audit panel for the target at ${cwd}. You have its profile below; use it to target the logic and the system rather than guessing at the stack. If the target is not software, reinterpret the angle for its domain: attack assumptions, evidence gaps, feasibility, incentives and failure modes instead of code paths.

PROJECT PROFILE
${renderProfile(profile)}

YOUR ANGLE: ${angle}
MISSION: ${mission}
${focus ? `FOCUS: ${focus}` : ''}

${rules}

${deliverable}`
}

/** Fix-turn prompt for the main agent. */
export function renderFixPrompt({ wave, cwd, findings, checks, reportPath }) {
  const lines = findings.map((f, index) => {
    const evidence = String(f.evidence ?? '').slice(0, 400)
    const comparison = typeof f.comparison === 'string' && f.comparison.length > 0 ? `\n   Comparison: ${f.comparison.slice(0, 300)}` : ''
    return `${index + 1}. [${f.family}][${f.severity}] ${f.title} — ${f.location}\n   Evidence: ${evidence}${comparison}\n   Fix: ${f.fix}`
  })
  return `Audit wave ${wave} found these issues in ${cwd}. Fix ONLY the listed items; do not start new features or unrelated refactors. Run the project's checks (${checks}) and verify the fixes. The full report is at ${reportPath}.

${lines.join('\n')}

When done, reply with a terse list: what you changed, what you verified, what you could not fix and why.`
}
