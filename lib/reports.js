/** Durable audit artifacts: manifest, per-wave JSON and markdown, final summary. */

import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** Resolve the default report root outside the project so audits never dirty a repo. */
export function defaultReportRoot() {
  return join(homedir(), '.dsh', 'audits')
}

/** Create a fresh run directory. */
export async function createRunDir({ root, sessionId, runId }) {
  const dir = join(root ?? defaultReportRoot(), sanitize(sessionId), sanitize(runId))
  await mkdir(dir, { recursive: true })
  return dir
}

function sanitize(value) {
  return String(value).replace(/[^a-zA-Z0-9._-]/g, '_')
}

/** Write one JSON artifact. */
export async function writeJson(path, value) {
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

/** Write one text artifact. */
export async function writeText(path, value) {
  await writeFile(path, value, 'utf8')
}

/** Write the manifest that describes the run. */
export async function writeManifest(runDir, manifest) {
  await writeJson(join(runDir, 'manifest.json'), manifest)
}

/** Write one wave's machine and human reports. */
export async function writeWave(runDir, wave, payload, markdown) {
  await writeJson(join(runDir, `wave-${wave}.json`), payload)
  await writeText(join(runDir, `wave-${wave}.md`), markdown)
}

/** Write the final summary. */
export async function writeSummary(runDir, summary, markdown) {
  await writeJson(join(runDir, 'summary.json'), summary)
  await writeText(join(runDir, 'summary.md'), markdown)
}
