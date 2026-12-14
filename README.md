# dsh-audit

A [DSH](https://github.com/deepseek-ai/dsh) plugin that turns a session into a
blind, harsh audit panel. One slash command starts a swarm of independent
critic and breaker subagents, collects structured findings, fixes the worst of
them, and repeats until nothing is left.

```
/audit
```

## What it does

- **One wave = 10 critics + 10 breakers** (both configurable). Every reviewer is
  an independent subagent, admitted together but paced so the provider is not
  hit as one burst.
- **Critics are blind, third-party testers.** Their prompt carries no product
  profile, path, stack, or user focus. They are told to be harsh, to assume the
  product is bad until it proves otherwise, to report at least three findings,
  and to compare every finding against a better product of the same kind.
- **Breakers get context.** They receive the project profile (languages,
  manifests, test command, docs, git, UI) and attack logic, inputs, concurrency,
  persistence, security, failure paths, resources, configuration, and build.
- **Structured findings.** Every reviewer returns JSON with severity, title,
  location, evidence, comparison, and a concrete fix; the plugin merges,
  deduplicates, ranks, and writes a report.
- **Fix turns.** The main agent gets the top blockers/majors with the evidence
  and runs the project's detected checks before the next wave.
- **No wave cap.** Without a time argument it keeps going until a clean wave
  (nothing worse than a nit), `/audit stop`, or a human prompt. With a time
  budget it runs until that budget, even through clean waves.
- **Same-child retries.** A reviewer that fails or returns unusable output is
  retried inside its own child session — no new subagent, no respawn storm.
- **In-session Audit view.** A third conversation tab next to Chat and
  Trajectory: live wave, reviewer counts, severity counts, findings, and Stop.
- **Works on more than code.** If the target is not a software project, critics
  switch to domain-neutral angles (research, product opportunity, document,
  process) and compare against the best of that category.

## Requirements

- DSH Web (tested on `0.2.2-rc.1`) with the `web` profile.
- A model provider that supports subagents (`spawn`).

## Install

### DSH Web

1. Open **Plugins** in the sidebar.
2. Choose **Install bundle**.
3. Enter the GitHub spec:

   ```
   github:scwfyahu/dsh-audit
   ```

4. Install, then reload the page if the **Audit** tab does not appear yet.

### CLI

```bash
dsh plugin --profile web add github:scwfyahu/dsh-audit
```

Then add `"dsh-audit"` to `dsh.profile.bundles` in
`~/.dsh/profiles/web/package.json`:

```json
"dsh": { "profile": { "bundles": [ "...", "dsh-audit" ] } }
```

and restart `dsh web`.

For a local checkout:

```bash
git clone https://github.com/scwfyahu/dsh-audit.git
dsh plugin --profile web add /absolute/path/to/dsh-audit
```

…and add the bundle the same way.

## Usage

```text
/audit                           # no time limit: runs until a clean wave
/audit 30m                       # 30-minute budget
/audit 30m the payment flow      # time + focus
/audit 30m --critics 20 --breakers 20
/audit 10m --concurrency 5       # how many reviewers may run at once
/audit 30m --path bantay         # audit one project from a parent workspace
/audit status                    # wave, in-flight, missed, report path
/audit stop                      # abort the wave and finish now
```

Time accepts `s`, `m`, `h` (`90s`, `20m`, `2h`). Everything after the time is
the focus. If the session's working directory is a workspace of several
projects, `/audit` infers which child the session has been working on; `--path`
overrides it.

## Configuration

The bundle ships sensible defaults in `cordis.patch.yml`:

| key | default | meaning |
| --- | --- | --- |
| `critics` | `10` | blind critics per wave |
| `breakers` | `10` | contextual breakers per wave |
| `concurrency` | `10` | reviewer activations in flight |
| `rateLimitPerMinute` | `30` | admission pace across all reviewers |
| `reviewerReasoningEffort` | `low` | reasoning effort for reviewers |
| `reviewerMaxToolCalls` | `12` | tool-call budget per reviewer |
| `fixFindings` | `12` | findings handed to one fix turn |
| `provider` | `spawn` | subagent provider |
| `maxAgents` | `2000` | hard cap on reviewer activations |

Override any of them in your profile patch under the `audit` entry:

```yaml
- id: audit
  config:
    critics: 20
    breakers: 20
    concurrency: 20
    rateLimitPerMinute: 60
```

## Reports

Each run writes to `~/.dsh/audits/<sessionId>/<runId>/`:

- `manifest.json` — roster, target, focus, profile
- `wave-N.json` / `wave-N.md` — every reviewer result and finding
- `summary.md` / `summary.json` — outcome, counts, open findings
- `scratch/<ID>/` — reviewer scratch files, never inside the target

## Notes and limits

- Reviewers are read-only **by instruction**: the harness gives them the
  parent's tools, so a reviewer could edit if it ignored the rule.
- Admissions are paced; 100 simultaneous reviewer sessions have OOM'd an 8 GB
  host during testing, which is why the defaults are 10 + 10 at concurrency 10.
- Reviewer token usage is not reported to the host token meter.
- Same-child retries are bounded only by a time budget or `/audit stop`; a
  permanently failing reviewer will keep retrying.

## License

MIT
