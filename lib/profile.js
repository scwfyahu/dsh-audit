/** Project discovery: turn the working directory into a small, prompt-friendly profile. */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

const MANIFESTS = [
  'package.json',
  'pyproject.toml',
  'setup.py',
  'requirements.txt',
  'Cargo.toml',
  'go.mod',
  'build.gradle',
  'build.gradle.kts',
  'pom.xml',
  'Makefile',
  'composer.json',
  'Gemfile',
]

const DOC_NAMES = ['README.md', 'README', 'README.rst', 'CONTRIBUTING.md', 'AGENTS.md', 'docs']

function safeRead(path, max = 200_000) {
  try {
    const stat = statSync(path)
    if (!stat.isFile() || stat.size > max) return undefined
    return readFileSync(path, 'utf8')
  } catch {
    return undefined
  }
}

function listDir(path) {
  try {
    return readdirSync(path)
  } catch {
    return []
  }
}

function findGitRoot(start) {
  let current = resolve(start)
  for (let depth = 0; depth < 8; depth += 1) {
    if (existsSync(join(current, '.git'))) return current
    const parent = resolve(current, '..')
    if (parent === current) break
    current = parent
  }
  return undefined
}

function detectLanguages(cwd, entries) {
  const languages = new Set()
  const extLanguages = {
    '.js': 'JavaScript',
    '.mjs': 'JavaScript',
    '.cjs': 'JavaScript',
    '.ts': 'TypeScript',
    '.tsx': 'TypeScript',
    '.jsx': 'JavaScript',
    '.py': 'Python',
    '.rs': 'Rust',
    '.go': 'Go',
    '.java': 'Java',
    '.kt': 'Kotlin',
    '.rb': 'Ruby',
    '.php': 'PHP',
    '.cs': 'C#',
    '.c': 'C',
    '.h': 'C',
    '.cpp': 'C++',
    '.hpp': 'C++',
    '.swift': 'Swift',
    '.sh': 'Shell',
  }
  const scan = (dir, depth) => {
    if (depth > 2) return
    for (const entry of listDir(dir).slice(0, 200)) {
      if (entry.startsWith('.') || entry === 'node_modules' || entry === 'dist' || entry === 'build' || entry === 'target' || entry === '__pycache__') continue
      const full = join(dir, entry)
      let stat
      try {
        stat = statSync(full)
      } catch {
        continue
      }
      if (stat.isDirectory()) {
        scan(full, depth + 1)
        continue
      }
      const ext = entry.slice(entry.lastIndexOf('.'))
      if (extLanguages[ext]) languages.add(extLanguages[ext])
    }
  }
  scan(cwd, 0)
  if (languages.size === 0 && entries.includes('package.json')) languages.add('JavaScript')
  return [...languages].slice(0, 6)
}

function detectTestCommand(cwd, manifestName) {
  if (manifestName === 'package.json') {
    const pkg = safeRead(join(cwd, 'package.json'))
    if (pkg) {
      try {
        const parsed = JSON.parse(pkg)
        if (parsed.scripts && typeof parsed.scripts.test === 'string' && parsed.scripts.test.trim() && !/no test specified/i.test(parsed.scripts.test)) {
          const pm = existsSync(join(cwd, 'pnpm-lock.yaml')) ? 'pnpm' : existsSync(join(cwd, 'yarn.lock')) ? 'yarn' : 'npm'
          return `${pm} test`
        }
      } catch {
        // malformed package.json is itself a finding for the breakers
      }
    }
    return undefined
  }
  if (manifestName === 'pyproject.toml' || manifestName === 'setup.py' || manifestName === 'requirements.txt') {
    if (existsSync(join(cwd, 'tests')) || existsSync(join(cwd, 'test')) || listDir(cwd).some((f) => /^test_.*\.py$/.test(f))) return 'python3 -m pytest -q'
    return undefined
  }
  if (manifestName === 'Cargo.toml') return 'cargo test'
  if (manifestName === 'go.mod') return 'go test ./...'
  if (manifestName === 'build.gradle' || manifestName === 'build.gradle.kts') return existsSync(join(cwd, 'gradlew')) ? './gradlew test' : 'gradle test'
  if (manifestName === 'Makefile') {
    const make = safeRead(join(cwd, 'Makefile'))
    if (make && /^test:/m.test(make)) return 'make test'
    return undefined
  }
  return undefined
}

function detectUi(cwd, entries) {
  if (entries.some((f) => /\.(tsx|jsx|vue|svelte|html)$/.test(f))) return true
  if (['index.html', 'public', 'src'].some((f) => entries.includes(f))) {
    if (entries.includes('index.html')) return true
  }
  const pkg = safeRead(join(cwd, 'package.json'))
  if (pkg) {
    try {
      const parsed = JSON.parse(pkg)
      const deps = { ...(parsed.dependencies ?? {}), ...(parsed.devDependencies ?? {}) }
      const uiDeps = ['react', 'react-dom', 'vue', 'svelte', 'next', 'nuxt', 'solid-js', 'electron', '@tauri-apps/api', 'preact', 'lit']
      if (uiDeps.some((d) => Object.prototype.hasOwnProperty.call(deps, d))) return true
      if (parsed.scripts && Object.values(parsed.scripts).some((s) => /vite|webpack|next dev|astro|remix/i.test(String(s)))) return true
    } catch {
      // ignore
    }
  }
  return false
}

/**
 * Inspect one working directory.
 * @param {string} cwd - absolute or resolvable project directory.
 * @returns {object} profile used by the reviewers.
 */
export function detectProfile(cwd) {
  const root = resolve(cwd)
  const entries = listDir(root)
  const gitRoot = findGitRoot(root)
  const manifests = MANIFESTS.filter((name) => entries.includes(name))
  const docs = DOC_NAMES.filter((name) => entries.includes(name))
  const primaryManifest = manifests[0]
  const testCommand = primaryManifest === undefined ? undefined : detectTestCommand(root, primaryManifest)
  const languages = detectLanguages(root, entries)
  const hasUi = detectUi(root, entries)
  const notes = []
  if (entries.some((f) => /trap[-_ ]?pack/i.test(f))) notes.push('trap pack present')
  if (entries.includes('migrations') || existsSync(join(root, 'migrations'))) notes.push('database migrations present')
  if (entries.some((f) => /openapi|swagger/i.test(f))) notes.push('OpenAPI schema present')
  if (gitRoot !== undefined && gitRoot !== root) notes.push(`git root is ${gitRoot}`)
  if (entries.includes('.env.example') || entries.includes('.env')) notes.push('environment file present')
  const directories = []
  let projectChildren = 0
  for (const entry of entries) {
    if (entry.startsWith('.') || entry === 'node_modules' || entry === '__pycache__') continue
    const full = join(root, entry)
    try {
      if (!statSync(full).isDirectory()) continue
      directories.push(entry)
      if (existsSync(join(full, '.git')) || MANIFESTS.some((name) => existsSync(join(full, name)))) projectChildren += 1
    } catch {
      // unreadable entry
    }
  }
  const directoryCount = directories.length
  const looksLikeWorkspace = gitRoot === undefined && manifests.length === 0 && projectChildren >= 3
  if (looksLikeWorkspace) notes.push(`looks like a workspace of ${directoryCount} projects, not one project`)
  return {
    cwd: root,
    gitRoot,
    isGit: gitRoot !== undefined,
    entries,
    manifests,
    primaryManifest,
    languages,
    testCommand,
    docs,
    hasUi,
    directoryCount,
    directories,
    projectChildren,
    looksLikeWorkspace,
    notes,
  }
}
