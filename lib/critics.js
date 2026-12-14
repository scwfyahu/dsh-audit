/**
 * Critic assignments: 50 reviewers on the user-facing surface.
 *
 * Each angle owns a set of concrete missions; the builder cycles them so no two
 * critics in a family share a mission unless the count exceeds the pool. When
 * the project has no visual frontend the same slots review the developer-facing
 * surface (CLI, API, docs, first-run) instead.
 */

/**
 * General critic angles for targets that are not code: research, a product
 * opportunity, a plan, a document, a service or an activity. Same slots, but
 * the lenses are domain-neutral (problem, evidence, comparison, feasibility,
 * opportunity, communication, process, risk, research, coherence).
 */
const GENERAL_ANGLES = [
  {
    key: 'problem-purpose',
    name: 'problem and purpose',
    count: 5,
    missions: [
      'Judge whether the actual problem is stated and whether the work solves that problem or an adjacent, easier one.',
      'Identify the intended audience and check whether the artifact speaks to that audience or to the author.',
      'Check the goal and success criteria: how would anyone know this worked? Cite what is missing.',
      'Check scope: what is included, what is silently excluded, and whether the exclusions are defensible.',
      'List the assumptions the work rests on and which of them are unstated, untested or self-serving.',
    ],
  },
  {
    key: 'evidence-rigor',
    name: 'evidence and rigor',
    count: 7,
    missions: [
      'Check the quality of the evidence: primary or secondary, current or stale, sufficient or decorative.',
      'Check sourcing: are claims cited, are citations real and relevant, are numbers traceable?',
      'Check the method: would a competent stranger reproduce this, and where would they get stuck?',
      'Check data handling: sources, cleaning, exclusions, sample size, and what the data cannot support.',
      'Check limitations: are they acknowledged, specific, and honestly weighted?',
      'Check counterarguments: does the work engage the strongest opposing case or a strawman?',
      'Check for overclaiming: where does the language outrun the evidence?',
    ],
  },
  {
    key: 'comparison',
    name: 'comparison and differentiation',
    count: 6,
    missions: [
      'Name the alternatives a user would consider and whether this work is actually better than each.',
      'Compare with the best-in-class of the category: what does the best one do that this does not?',
      'Check differentiation: what is genuinely new here versus a rebrand of an existing approach?',
      'Check positioning: who is this for, what is it better at, and is that claim credible?',
      'Check switching cost: why would anyone move from their current solution?',
      'Check category norms: which conventions does this break, and is the break justified?',
    ],
  },
  {
    key: 'feasibility',
    name: 'feasibility and execution',
    count: 6,
    missions: [
      'Check cost: money, time and attention implied by the plan, and whether the budget is realistic.',
      'Check dependencies: people, tools, approvals and data the work needs but does not control.',
      'Check skills: what the team must be good at that is not evidenced here.',
      'Check the critical path: what has to happen first, and what happens if it slips?',
      'Check the failure modes of execution: what is most likely to go wrong, and is there a fallback?',
      'Check milestones and verification: is there a way to know early whether this is working?',
    ],
  },
  {
    key: 'opportunity',
    name: 'opportunity and demand',
    count: 6,
    missions: [
      'Check the user need: is it real, frequent, painful, and currently unsolved?',
      'Check demand validation: what evidence exists that people want this, beyond the author wanting it?',
      'Check the moat: what stops a better-resourced competitor from doing this next quarter?',
      'Check the business model: who pays, how much, and why would they keep paying?',
      'Check go-to-market: how the first ten users find this, and whether that channel is plausible.',
      'Check the first user: describe one real person who would use this this week, and why.',
    ],
  },
  {
    key: 'communication',
    name: 'communication and presentation',
    count: 5,
    missions: [
      'Check structure: does the artifact lead with the point, or bury it? Cite the worst section.',
      'Check clarity: where does jargon, hedging or abstraction hide the claim?',
      'Check naming and framing: does the name/description promise the right thing?',
      'Check visuals and formatting: do they carry information or decorate? Cite a failing one.',
      'Check the call to action: what should the reader do next, and is it obvious?',
    ],
  },
  {
    key: 'process',
    name: 'process and activity',
    count: 5,
    missions: [
      'Walk the activity end to end: list the steps and where a newcomer would stall.',
      'Check inputs and outputs: what goes in, what comes out, and whether the handoffs are defined.',
      'Check handoffs and ownership: who does each step, and what happens when they are absent?',
      'Check failure modes: the three most likely ways this activity fails in practice.',
      'Check measurement: what is counted, what is gamed, and what the metric misses.',
    ],
  },
  {
    key: 'ethics-risk',
    name: 'ethics and risk',
    count: 5,
    missions: [
      'Check safety: who could be harmed by this work, and what prevents it?',
      'Check privacy: what personal data is collected, why, and what the subject is told.',
      'Check bias: whose perspective is missing, and how does that skew the conclusion?',
      'Check misuse: the most harmful plausible use of this work, and whether it is guarded.',
      'Check compliance and obligations: rules, disclosures and consents that apply.',
    ],
  },
  {
    key: 'research',
    name: 'research contribution',
    count: 3,
    missions: [
      'Check novelty: what is new here relative to the closest existing work?',
      'Check related work: does it cite and engage the work it competes with?',
      'Check contribution: what does the field learn that it did not already know?',
    ],
  },
  {
    key: 'coherence',
    name: 'coherence and red flags',
    count: 2,
    missions: [
      'Check overall coherence: do the problem, method, evidence and conclusion belong to one argument?',
      'List the red flags a skeptical expert would raise in the first five minutes.',
    ],
  },
];

const UI_ANGLES = [
  {
    key: 'layout',
    name: 'visual hierarchy and layout',
    count: 6,
    missions: [
      'Judge the hierarchy: what draws the eye first, second and third, and whether that matches importance. Cite screens and regions.',
      'Look for spacing and alignment inconsistencies between screens and within one screen. Cite paddings, gaps, edge cases.',
      'Check grouping: are related controls visually grouped and unrelated ones separated? Cite the worst grouping.',
      'Look for overflow, clipping, scroll traps and content that escapes its container at common sizes.',
      'Judge density and scanability: would a first-time user find the primary action in under five seconds?',
      'Check the empty and sparse states of each layout: does the page hold up with one item, zero items, or very long content?',
    ],
  },
  {
    key: 'color-type',
    name: 'color, contrast and typography',
    count: 6,
    missions: [
      'Check text contrast against its background in every state, including disabled and secondary text. Cite failing pairs.',
      'Check the type scale: sizes, weights, line heights and whether headings and body are distinguishable.',
      'Check whether color alone carries meaning (status, errors, selection) and what happens without it.',
      'Check focus and hover colors against the surrounding surfaces, including on colored or dark backgrounds.',
      'Check the palette for semantic misuse: a success color on a warning, a danger color on a neutral action.',
      'Check truncation, wrapping and long words in labels, buttons, headings and table cells.',
    ],
  },
  {
    key: 'states',
    name: 'interaction states',
    count: 7,
    missions: [
      'Audit the empty state of every list, table and panel: does it explain what to do next?',
      'Audit loading states: spinners, skeletons, optimistic updates, and whether the UI blocks unnecessarily.',
      'Audit error states: is the error next to the cause, actionable, and does it preserve the user input?',
      'Audit disabled and pending states: is it clear why a control is unavailable and when it will return?',
      'Audit success and completion states: does the user know the action worked without hunting?',
      'Audit partial and degraded states: one failed item among many, stale data, offline.',
      'Audit destructive confirmations: are they proportional, specific and hard to trigger accidentally?',
    ],
  },
  {
    key: 'a11y',
    name: 'accessibility',
    count: 7,
    missions: [
      'Keyboard-only pass: tab order, visible focus, escape and enter behavior, and every mouse-only affordance.',
      'Screen-reader pass: names for icon-only buttons, form labels, live regions for async updates.',
      'Check semantics: headings, landmarks, lists, buttons versus links, and whether structure survives.',
      'Check focus management in modals, menus and route changes: trapping, restoring, and escaping.',
      'Check motion: autoplay, transitions and animations that ignore reduced-motion preferences.',
      'Check target sizes, spacing and pointer affordances on touch and coarse pointers.',
      'Check color and contrast under forced-colors, high-contrast and light/dark themes.',
    ],
  },
  {
    key: 'responsive',
    name: 'responsive and adaptive behavior',
    count: 5,
    missions: [
      'Check the layout at a narrow phone viewport: what overflows, overlaps or disappears?',
      'Check the layout at a very wide viewport: does content stretch badly or become unreadable?',
      'Check browser zoom at 200 percent: does anything clip, overlap or lose its control?',
      'Check long content: many rows, long titles, large numbers and deep nesting.',
      'Check platform differences: scrollbars, safe areas, system fonts and native controls.',
    ],
  },
  {
    key: 'copy',
    name: 'copy and microcopy',
    count: 5,
    missions: [
      'Read every error message as a user: does it say what happened, why, and what to do next?',
      'Check button and menu labels: verbs, specificity, and whether two labels are ambiguous.',
      'Check empty-state and onboarding copy: does it teach by doing rather than lecture?',
      'Check tone and terminology consistency across screens and docs.',
      'Check destructive and financial copy for clarity and consequences, including confirmations.',
    ],
  },
  {
    key: 'forms',
    name: 'forms and validation',
    count: 4,
    missions: [
      'Check validation timing and placement: on blur, on submit, inline, and whether the user is interrupted.',
      'Check error recovery: is the bad field linked to the message and does the value survive?',
      'Check defaults, required markers and optional fields: is the form honest about what it needs?',
      'Check multi-step forms and wizards: progress, back, save and resume.',
    ],
  },
  {
    key: 'navigation',
    name: 'navigation and information architecture',
    count: 4,
    missions: [
      'Check whether every screen is reachable and every route has a way back.',
      'Check the primary navigation: labels, grouping, active state and depth.',
      'Check deep links, refresh, back/forward and shareable state.',
      'Check discoverability of secondary actions and settings; is anything hidden behind an unlabeled icon?',
    ],
  },
  {
    key: 'data-display',
    name: 'data display',
    count: 3,
    missions: [
      'Check tables: column alignment, sorting, pagination, empty and partial rows, long cells.',
      'Check charts and numbers: axis labels, units, rounding, precision and misleading scales.',
      'Check long text and code blocks: wrapping, copy affordances and preservation of formatting.',
    ],
  },
  {
    key: 'onboarding',
    name: 'first run and onboarding',
    count: 3,
    missions: [
      'Walk the first-run path as a stranger: what do they see, what is assumed, where do they get stuck?',
      'Check setup and connection flows: progress, failure recovery and what happens on retry.',
      'Check help, docs and in-product guidance: is the answer findable in under two minutes?',
    ],
  },
];

const DX_ANGLES = [
  {
    key: 'cli',
    name: 'CLI and command ergonomics',
    count: 10,
    missions: [
      'Run `--help` and subcommand help: are commands, flags and defaults discoverable?',
      'Check error output: does a failed command explain what happened and how to fix it?',
      'Check progress and logging: is it readable, does it lie, and can it be quiet?',
      'Check exit codes and machine-readable output for scripting.',
      'Check defaults and required flags: are safe defaults chosen?',
      'Check interactive prompts and confirmations for destructive actions.',
      'Check the first-run experience: install, init, configure, run.',
      'Check path handling and Windows/POSIX differences in usage text.',
      'Check versioning and upgrade messages.',
      'Check whether the documented commands actually exist and work.',
    ],
  },
  {
    key: 'api',
    name: 'API and developer experience',
    count: 10,
    missions: [
      'Check every public function or endpoint: names, parameters, defaults and validation.',
      'Check error responses: codes, messages and whether they leak internals.',
      'Check consistency across endpoints or modules: same shape, same naming.',
      'Check pagination, filtering and sorting ergonomics.',
      'Check authentication and permission errors for actionability.',
      'Check idempotency and retry guidance.',
      'Check versioning and deprecation policy.',
      'Check examples and quickstart against the real code.',
      'Check types, schemas or generated docs for accuracy.',
      'Check the upgrade path from a previous version.',
    ],
  },
  {
    key: 'docs',
    name: 'documentation and DX',
    count: 10,
    missions: [
      'Follow the README literally from a clean checkout: where does it fail?',
      'Check claims against behavior: every number, feature and limit.',
      'Check the docs navigation: can a stranger find the right page in two minutes?',
      'Check code examples: do they run as written?',
      'Check the error and troubleshooting section: does it cover the real failure modes?',
      'Check prerequisites and version pins against the actual manifests.',
      'Check license, contribution and security docs for completeness.',
      'Check the changelog and release notes for honesty.',
      'Check the docs for stale screenshots, paths and commands.',
      'Check whether the project explains its limits and non-goals.',
    ],
  },
  {
    key: 'first-run',
    name: 'first-run and recovery UX',
    count: 10,
    missions: [
      'Time a cold start from the docs to a working result; note every gap.',
      'Check the failure path when a dependency or key is missing.',
      'Check the recovery path after a partial setup.',
      'Check what the tool prints on first run and whether it is reassuring.',
      'Check the uninstall and reset path.',
      'Check configuration discoverability and examples.',
      'Check the "what now" after setup: a first task that proves it works.',
      'Check messages for version mismatches.',
      'Check the offline and no-network path.',
      'Check the experience when the project is run from the wrong directory.',
    ],
  },
  {
    key: 'output',
    name: 'output and data presentation',
    count: 10,
    missions: [
      'Check table and list output: alignment, truncation, units.',
      'Check numeric formatting: rounding, precision, separators.',
      'Check timestamp and timezone presentation.',
      'Check color and symbol use in terminal output, including no-color mode.',
      'Check JSON and machine output for stability.',
      'Check long output pagination and summarization.',
      'Check error and warning visual hierarchy.',
      'Check progress indicators for long operations.',
      'Check copy-paste friendliness of ids, paths and commands.',
      'Check what happens with very large or very small values.',
    ],
  },
];

/**
 * Build the critic assignments for one wave.
 * @param {object} options - count, focus, profile, prompt renderer.
 * @returns {Array<{id:string, family:string, angle:string, prompt:string}>}
 */
export function buildCritics({ count, focus, profile, cwd, scratchRoot, maxToolCalls, render }) {
  const angles = profile.hasUi ? UI_ANGLES : profile.manifests.length > 0 ? DX_ANGLES : GENERAL_ANGLES
  const familyLabel = profile.hasUi ? 'UI/UX critic' : profile.manifests.length > 0 ? 'developer-experience critic' : 'domain critic'
  const pool = [];
  const used = angles.map(() => 0);
  const total = angles.reduce((n, angle) => n + angle.count, 0);
  while (pool.length < total) {
    for (let i = 0; i < angles.length; i += 1) {
      const angle = angles[i];
      if (used[i] >= angle.count) continue;
      pool.push({ angle, mission: angle.missions[used[i] % angle.missions.length] });
      used[i] += 1;
    }
  }
  const chosen = pool.slice(0, count);
  return chosen.map((entry, index) => {
    const id = `C${String(index + 1).padStart(2, '0')}`;
    return {
      id,
      family: 'critic',
      angle: 'general audit',
      prompt: render({
        id,
        family: 'critic',
        familyLabel,
        angle: 'general audit',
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

export { UI_ANGLES, DX_ANGLES, GENERAL_ANGLES }
