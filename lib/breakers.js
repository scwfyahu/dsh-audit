/**
 * Breaker assignments: 50 reviewers trying to break the logic and the system.
 *
 * Breakers may run the project's programs, but never edit the repository; all
 * artifacts go to their scratch directory. Findings must carry file:line or
 * command output.
 */

const BREAKER_ANGLES = [
  {
    key: 'input-fuzz',
    name: 'inputs and boundaries',
    count: 8,
    missions: [
      'Feed empty, null, missing and wrong-typed values into the main entry points; report the first unhandled failure.',
      'Feed boundary values: zero, one, negative, max integers, empty strings and whitespace-only input.',
      'Feed unicode and hostile text: emoji, right-to-left overrides, control characters, very long strings, JSON-breaking quotes.',
      'Feed malformed files and payloads: truncated, wrong format, duplicate keys, deeply nested structures.',
      'Feed contradictory or impossible values (end before start, negative counts, overlapping ranges) and report what the system does.',
      'Try the main flows with the wrong order of operations, repeated submissions and double-clicks.',
      'Try inputs the docs never mention: unknown flags, unexpected positional arguments, mixed case identifiers.',
      'Try the largest realistic input the project claims to support and report time, memory and correctness.',
    ],
  },
  {
    key: 'state-concurrency',
    name: 'state and concurrency',
    count: 7,
    missions: [
      'Run two instances of the main operation at the same time and report collisions, lost writes or corrupted state.',
      'Trigger reentrancy: call the same operation from inside its own callback or retry path.',
      'Check idempotency: repeat the exact same request twice and compare the resulting state.',
      'Interrupt the main operation at three different points (SIGINT, timeout, kill) and inspect the leftover state.',
      'Check ordering assumptions: what happens if an async step resolves out of order?',
      'Check shared mutable state across sessions, requests or threads, and whether locks or queues actually hold.',
      'Check the retry path: does a retry duplicate side effects, spend twice, or double-send?',
    ],
  },
  {
    key: 'persistence',
    name: 'persistence and recovery',
    count: 6,
    missions: [
      'Corrupt the persistent store (truncate, flip bytes, delete the tail) and report whether the project detects it.',
      'Kill the process mid-write and report whether the next start recovers, loses data or crashes.',
      'Check migration and upgrade paths: open an older state with the new code.',
      'Check atomicity: a failure halfway through a multi-file write.',
      'Check backup/restore and export/import round trips for data loss.',
      'Check concurrent readers and writers on the same store.',
    ],
  },
  {
    key: 'security',
    name: 'security and permissions',
    count: 7,
    missions: [
      'Try path traversal and absolute paths in every identifier that becomes a filename.',
      'Try injection through every input that reaches a shell, SQL, template, HTML or log.',
      'Search for secrets in the repo, generated artifacts, logs and error output; check what a leaked key would expose.',
      'Check permission boundaries: can a low-privilege path trigger a high-privilege action?',
      'Check the approval or confirmation gates for bypasses via flags, env vars, direct API calls or retries.',
      'Check network egress: allowlists, redirects, userinfo and DNS tricks.',
      'Check what ends up in shared surfaces: traces, dashboards, exports, crash reports.',
    ],
  },
  {
    key: 'failure-paths',
    name: 'error paths and failure injection',
    count: 6,
    missions: [
      'Make every dependency fail (network, disk, model endpoint, subprocess) and report whether the failure is clean and actionable.',
      'Inject timeouts and slow responses; check retry storms, partial results and hanging waits.',
      'Make the output directory read-only or full and report what the user sees.',
      'Kill a subprocess or child mid-operation and report orphans and zombies.',
      'Return malformed responses from every external service and report parse failures and fallbacks.',
      'Check the failure path of the confirmation/approval step: reject, expire, retry.',
    ],
  },
  {
    key: 'resources',
    name: 'resources and scale',
    count: 5,
    missions: [
      'Run the heaviest documented workload and measure time, memory and disk.',
      'Try a workload ten times larger than documented and report where it breaks first.',
      'Look for unbounded growth: caches, logs, queues, event lists, temp files.',
      'Check cleanup on normal and abnormal exit: locks, temp dirs, sockets, child processes.',
      'Check cost controls: what happens when the budget is near or exceeded?',
    ],
  },
  {
    key: 'time-locale',
    name: 'time, locale and platform',
    count: 4,
    missions: [
      'Change the timezone and run the date-dependent paths; report drift, DST and off-by-one.',
      'Change the locale and number/date formatting; report parsing and display mismatches.',
      'Check leap days, month ends and clock skew.',
      'Check the platform assumptions: paths, shells, line endings, case sensitivity, Windows versus POSIX.',
    ],
  },
  {
    key: 'config-env',
    name: 'configuration and environment',
    count: 4,
    missions: [
      'Feed bad, partial and contradictory configuration and report startup failures and silent fallbacks.',
      'Check precedence between files, env vars, flags and defaults.',
      'Check what happens with a missing or stale environment (empty HOME, no network, no TTY).',
      'Check config reload and restart behavior: does a change take effect, and is the old state cleaned up?',
    ],
  },
  {
    key: 'build-deps',
    name: 'build, dependencies and supply chain',
    count: 3,
    missions: [
      'Do a clean install from the lockfile and report unpinned, missing or unreachable dependencies.',
      'Check that the documented build/test commands work from a fresh clone.',
      'Check licenses, vendored code and supply-chain risks in the dependency tree.',
    ],
  },
];

/**
 * Build the breaker assignments for one wave.
 * @param {object} options - count, focus, profile, prompt renderer.
 * @returns {Array<{id:string, family:string, angle:string, prompt:string}>}
 */
export function buildBreakers({ count, focus, profile, cwd, scratchRoot, maxToolCalls, render }) {
  const pool = [];
  const used = BREAKER_ANGLES.map(() => 0);
  const total = BREAKER_ANGLES.reduce((n, angle) => n + angle.count, 0);
  while (pool.length < total) {
    for (let i = 0; i < BREAKER_ANGLES.length; i += 1) {
      const angle = BREAKER_ANGLES[i];
      if (used[i] >= angle.count) continue;
      pool.push({ angle, mission: angle.missions[used[i] % angle.missions.length] });
      used[i] += 1;
    }
  }
  const chosen = pool.slice(0, count);
  return chosen.map((entry, index) => {
    const id = `X${String(index + 1).padStart(2, '0')}`;
    return {
      id,
      family: 'breaker',
      angle: entry.angle.name,
      prompt: render({
        id,
        family: 'breaker',
        familyLabel: 'breaker',
        angle: entry.angle.name,
        mission: entry.mission,
        focus,
        profile,
        cwd,
        scratch: `${scratchRoot}/${id}`,
        maxToolCalls,
        noUi: !profile.hasUi,
      }),
    };
  });
}

export { BREAKER_ANGLES };
