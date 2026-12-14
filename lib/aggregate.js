/** Normalize, dedupe, rank and render reviewer findings. */

const SEVERITY_ORDER = { BLOCKER: 0, MAJOR: 1, MINOR: 2, NIT: 3 }
const SEVERITY_LABEL = { BLOCKER: 'BLOCKER', MAJOR: 'MAJOR', MINOR: 'MINOR', NIT: 'NIT' }

function asText(value, max = 2000) {
  return typeof value === 'string' ? value.slice(0, max) : ''
}

/**
 * Turn raw reviewer results into normalized rows.
 * @param {Array<{spec: object, structured?: unknown, error?: string}>} raw
 * @returns {Array<object>}
 */
export function normalizeResults(raw) {
  const rows = []
  for (const entry of raw) {
    const spec = entry.spec
    const value = entry.structured
    if (value === undefined || value === null || typeof value !== 'object') {
      rows.push({ id: spec.id, family: spec.family, angle: spec.angle, verdict: 'MISSED', findings: [], error: entry.error ?? 'no structured result', tried: '' })
      continue
    }
    const findings = Array.isArray(value.findings) ? value.findings : []
    rows.push({
      id: spec.id,
      family: spec.family,
      angle: spec.angle,
      verdict: ['BROKEN', 'WEAK', 'OK'].includes(value.verdict) ? value.verdict : 'WEAK',
      tried: asText(value.tried, 500),
      error: undefined,
      findings: findings
        .filter((f) => f && typeof f === 'object')
        .map((f) => ({
          id: spec.id,
          family: spec.family,
          angle: spec.angle,
          severity: SEVERITY_LABEL[String(f.severity ?? '').toUpperCase()] ?? 'MINOR',
          title: asText(f.title, 300),
          location: asText(f.location, 300),
          evidence: asText(f.evidence, 1200),
          comparison: asText(f.comparison, 400),
          fix: asText(f.fix, 600),
        }))
        .filter((f) => f.title.length > 0),
    })
  }
  return rows
}

/** Flatten and dedupe findings across reviewers. */
export function aggregate(results) {
  const seen = new Set()
  const findings = []
  for (const result of results) {
    for (const finding of result.findings) {
      const key = `${finding.family}|${finding.location.toLowerCase()}|${finding.title.toLowerCase()}`
      if (seen.has(key)) continue
      seen.add(key)
      findings.push(finding)
    }
  }
  findings.sort((a, b) => {
    const bySeverity = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]
    if (bySeverity !== 0) return bySeverity
    if (a.family !== b.family) return a.family === 'breaker' ? -1 : 1
    return a.location.localeCompare(b.location)
  })
  const counts = { BLOCKER: 0, MAJOR: 0, MINOR: 0, NIT: 0 }
  for (const finding of findings) counts[finding.severity] += 1
  return { findings, counts }
}

/** Whether a wave has anything worth a fix turn. */
export function hasActionable(findings) {
  return findings.some((finding) => finding.severity === 'BLOCKER' || finding.severity === 'MAJOR')
}

/** The findings to put in front of the main agent. */
export function topFindings(findings, limit) {
  return findings
    .filter((finding) => finding.severity === 'BLOCKER' || finding.severity === 'MAJOR')
    .slice(0, limit)
}

/** Render one wave as markdown. */
export function renderWaveMarkdown({ wave, startedAt, finishedAt, results, findings, counts, cwd, focus }) {
  const lines = []
  lines.push(`# Audit wave ${wave}`)
  lines.push('')
  lines.push(`- Project: ${cwd}`)
  if (focus) lines.push(`- Focus: ${focus}`)
  lines.push(`- Started: ${startedAt}`)
  lines.push(`- Finished: ${finishedAt}`)
  lines.push(`- Reviewers: ${results.length} (${results.filter((r) => r.family === 'critic').length} critics, ${results.filter((r) => r.family === 'breaker').length} breakers)`)
  lines.push(`- Findings: ${counts.BLOCKER} blocker, ${counts.MAJOR} major, ${counts.MINOR} minor, ${counts.NIT} nit`)
  lines.push('')
  for (const family of ['breaker', 'critic']) {
    const familyFindings = findings.filter((f) => f.family === family)
    const label = family === 'breaker' ? 'Breakers (logic/system)' : 'Critics (UI/UX)'
    lines.push(`## ${label}`)
    lines.push('')
    if (familyFindings.length === 0) {
      lines.push('_No findings._')
      lines.push('')
      continue
    }
    for (const finding of familyFindings) {
      lines.push(`### [${finding.severity}] ${finding.title}`)
      lines.push('')
      lines.push(`- Location: ${finding.location}`)
      lines.push(`- By: ${finding.id} · ${finding.angle}`)
      if (finding.evidence) lines.push(`- Evidence: ${finding.evidence.replace(/\n/g, ' / ')}`)
      if (finding.comparison) lines.push(`- Comparison: ${finding.comparison}`)
      if (finding.fix) lines.push(`- Fix: ${finding.fix}`)
      lines.push('')
    }
  }
  lines.push('## Reviewer verdicts')
  lines.push('')
  lines.push('| id | family | verdict | findings | tried |')
  lines.push('| --- | --- | --- | --- | --- |')
  for (const result of results) {
    const tried = (result.tried || result.error || '').replace(/\|/g, '\\|').slice(0, 120)
    lines.push(`| ${result.id} | ${result.family} | ${result.verdict} | ${result.findings.length} | ${tried} |`)
  }
  lines.push('')
  return lines.join('\n')
}

export { SEVERITY_ORDER }
