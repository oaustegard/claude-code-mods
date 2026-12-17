// Pure decisions of effort-escalator: the Jev request, its answer, the level
// to run a turn at (above or below the session's default), and the lines the
// model is asked to show.

// Jev rates the work, not the effort: how hard a task is does not depend on the model, but the effort a
// model needs for it does. A Fable turn on a moderate task needs less reasoning than a Haiku turn on the
// same task (Oskar, 2026-12-17), so EFFORT maps each rating to a level per model tier.
export type Rating = 'trivial' | 'routine' | 'moderate' | 'hard'
export const RATINGS: readonly Rating[] = ['trivial', 'routine', 'moderate', 'hard']
export type Level = 'low' | 'medium' | 'high' | 'xhigh' | 'max'
const ORDER: readonly Level[] = ['low', 'medium', 'high', 'xhigh', 'max']
export type Tier = 'haiku' | 'sonnet' | 'opus' | 'fable'
const TIERS: readonly Tier[] = ['haiku', 'sonnet', 'opus', 'fable']

/** True when `a` is a higher effort than `b`; an unknown or numeric level ranks lowest. */
export const above = (a: unknown, b: unknown): boolean =>
  ORDER.indexOf(String(a) as Level) > ORDER.indexOf(String(b) as Level)

/** The effort each tier runs a turn of each rating at. A turn with no confident rating is lifted to the
 *  routine level when the default sits below it. Opus's row is the mod's original behaviour, measured
 *  against 169 hand-labelled turns (2026-12-07); the other rows are set relative to it and are not yet measured.
 *  Opus's floor is medium because Artificial Analysis puts Opus at low effort at about Haiku at extra-high,
 *  and a session that ran routine turns at low did careless work (2026-12-16). That session's prompts were
 *  go-aheads for multi-step work, which the trivial criterion excludes; Opus runs only single-step work at low
 *  (Oskar, 2026-12-17: "perhaps something is trivial and could be done with a lower level effort, depending
 *  on the model"). The other rows assume a stronger model needs less reasoning for the same work; untested. */
export const EFFORT: Record<Tier, Record<Rating, Level>> = {
  fable: { trivial: 'low', routine: 'low', moderate: 'medium', hard: 'high' },
  opus: { trivial: 'low', routine: 'medium', moderate: 'high', hard: 'xhigh' },
  sonnet: { trivial: 'low', routine: 'medium', moderate: 'xhigh', hard: 'max' },
  haiku: { trivial: 'medium', routine: 'high', moderate: 'xhigh', hard: 'max' },
}
/** A model the table does not name is treated as Opus. */
export const DEFAULT_TIER: Tier = 'opus'

export const tierOf = (model: string | undefined | null): Tier =>
  TIERS.find(t => (model ?? '').toLowerCase().includes(t)) ?? DEFAULT_TIER

/** The lowest level a rated turn on `tier` runs at. */
export const floorOf = (tier: Tier): Level => EFFORT[tier].trivial

export const THETA = 0.8 // Jev's probability for a rating before the turn is moved to it, up or down
export const FAIL_MAX = 2 // failed tool calls in one turn before the model is told to escalate
export const PROMPT_CHARS = 4000
export const REPLY_CHARS = 1500
export const TIMEOUT_MS = 5000
export const OPT_OUT = '#no-escalate'

export const CRITERIA: Record<Rating, string> = {
  trivial:
    'Trivial: the whole job is one step with nothing to work out: answer from what is already in the conversation, a yes/no or one-fact lookup, run one named command and report it, a one-line change the message spells out. Not a go-ahead or "continue" for work with several steps.',
  routine:
    'Routine: a lookup, a status check, a question, opinion or idea to discuss, a confirmation or go-ahead for work already planned, running a known command, an edit, fix or feature whose change is clear, a task with many steps that are each straightforward.',
  moderate:
    'Moderate: a fix or feature whose approach has to be worked out, a change across several files, an investigation with several plausible causes, an experiment or comparison to run, a careful written deliverable.',
  hard:
    'Hard: debugging whose cause stays unclear after a first look, a design tradeoff with no obvious answer, a derivation or proof, or a second attempt after a failed one. Size, step count and file count alone are not hard.',
}

// The person can override the rating. Jev answers a second question in the same request: does the message
// ask for more or less effort than usual ("we need to try harder on this", Oskar, 2026-12-17, who asked
// that Jev, not a phrase list, decide). `#effort <level>` is exact syntax, so code reads it.
export type Ask = 'none' | 'more' | 'less'
export const ASKS: readonly Ask[] = ['none', 'more', 'less']
export const ASK_CRITERIA: Record<Ask, string> = {
  none: 'No request about effort: the message asks for work, answers a question, or gives a go-ahead without saying how hard to try.',
  more: 'Asks for more effort, care or depth than usual: try or think harder, be more careful or thorough, dig deeper, or says earlier attempts fell short and to put more into it.',
  less: 'Asks for less effort than usual: be quick, do not overthink, keep it light, a rough or fast answer is enough.',
}
const EXACT = /#effort[\s:=]+(low|medium|high|xhigh|max)\b/i

/** The level a `#effort <level>` tag in `text` names, or null. */
export const exactLevel = (text: string): Level | null => {
  const m = EXACT.exec(text)
  return m ? (m[1].toLowerCase() as Level) : null
}

/** The move to the person's exact level from `base`, in either direction; applied whatever the step
 *  arrives at when the default is not yet known. */
export const planExact = (level: Level, base: unknown): Move | null => {
  if (level === base) return null
  if (base === undefined) return { level, dir: 'set' }
  return { level, dir: above(base, level) ? 'down' : 'up' }
}

/** What a confident `asks` answer does to Jev's rating: more effort rates the turn hard and may only raise it;
 *  less rates it one grade below Jev's rating (trivial when unrated) and may only lower it. */
export const planAsked = (ask: Ask, rated: Rating | null, base: unknown, tier: Tier = DEFAULT_TIER): Move | null => {
  if (ask === 'more') {
    const m = plan('hard', base, tier)
    return m?.dir === 'up' ? m : null
  }
  if (ask === 'less') {
    const i = rated ? RATINGS.indexOf(rated) : 1
    const m = plan(RATINGS[Math.max(0, i - 1)], base, tier)
    return m?.dir === 'down' ? m : null
  }
  return plan(rated, base, tier)
}

/** The request the person made about effort, when Jev is confident of one. */
export const decideAsk = (q: Record<Ask, number>, theta = THETA): Ask =>
  q.more >= theta ? 'more' : q.less >= theta ? 'less' : 'none'

export type JevEnv = { typesafeKey?: string; cfAccount?: string; cfToken?: string; cfGateway?: string }
export type JevCall = { url: string; headers: Record<string, string>; body: string; gateway: boolean }

/** The Jev request rating `prompt`, or null with no transport configured. */
export const jevCall = (env: JevEnv, prompt: string, lastReply: string | null): JevCall | null => {
  const state = {
    setting:
      'A user message in a Claude Code session. The model works with tools (shell, files, web, GitHub) until the request is done. Reasoning effort is set per turn.',
    previous_assistant_reply: lastReply ? lastReply.slice(-REPLY_CHARS) : null,
    prompt: prompt.slice(0, PROMPT_CHARS),
  }
  const questions = {
    effort: {
      type: 'choice',
      instructions:
        'How hard is the work this message asks for? Judge the work, read with the previous reply for context, not the length of the message.',
      criteria: CRITERIA,
    },
    asks: {
      type: 'choice',
      instructions:
        'Does the person, in this message, explicitly ask for more or less effort than usual on the work? Judge only what they say about how hard to try, not how hard the work is.',
      criteria: ASK_CRITERIA,
    },
  }
  if (env.typesafeKey) {
    return {
      url: 'https://api.typesafe.ai/v1/systemone',
      headers: { Authorization: `Bearer ${env.typesafeKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'jev-latest', state, questions }),
      gateway: false,
    }
  }
  if (env.cfToken && env.cfAccount) {
    const headers: Record<string, string> = { Authorization: `Bearer ${env.cfToken}`, 'Content-Type': 'application/json' }
    if (env.cfGateway) headers['cf-aig-gateway-id'] = env.cfGateway
    return {
      url: `https://api.cloudflare.com/client/v4/accounts/${env.cfAccount}/ai/run`,
      headers,
      body: JSON.stringify({ model: 'typesafe/jev', input: { state, questions } }),
      gateway: true,
    }
  }
  return null
}

export type JevAnswer = { effort: Record<Rating, number>; asks: Record<Ask, number> }

/** Jev's probabilities per rating and per ask; throws with a short reason on a shape it does not expect. */
export const parseJev = (text: string, gateway: boolean): JevAnswer => {
  let ans: any
  try {
    const res = JSON.parse(text)
    ans = (gateway ? res.result.result : res).answers
  } catch {
    throw new Error(`unreadable answer: ${text.slice(0, 120)}`)
  }
  const read = <K extends string>(q: string, keys: readonly K[]) => {
    const out = {} as Record<K, number>
    for (const k of keys) {
      const v = ans?.[q]?.probabilities?.[k]
      const n = Number(v)
      if (v === undefined || v === null || Number.isNaN(n))
        throw new Error(`unexpected answer shape: ${JSON.stringify(ans).slice(0, 120)}`)
      out[k] = n
    }
    return out
  }
  return { effort: read('effort', RATINGS), asks: read('asks', ASKS) }
}

/** The rating Jev is confident of, or null when it is not sure. */
export const decide = (p: Record<Rating, number>, theta = THETA): Rating | null => {
  const best = RATINGS.reduce((a, b) => (p[b] > p[a] ? b : a))
  // Only a confident call moves the turn: a split between moderate and hard was mostly discussion.
  if (p[best] >= theta) return best
  // A split between trivial and routine is still confidently easy work: take the higher of the two.
  return p.trivial + p.routine >= theta ? 'routine' : null
}

export type Dir = 'up' | 'down' | 'set'
export type Move = { level: Level; dir: Dir }

/** How to move a turn on `tier` from the session's default `base` to the level the rating needs on that tier,
 *  or null to leave it. No rating still lifts a default below the tier's floor.
 *  With the default not yet seen (the session's first prompt) only a raise is made: a
 *  lowering needs to know there is something above `level` to come down from. */
export const plan = (rated: Rating | null, base: unknown, tier: Tier = DEFAULT_TIER): Move | null => {
  const level = EFFORT[tier][rated ?? 'routine']
  if (level === base) return null
  // Default unknown: only a raise, which `applies` never lets lower a step.
  if (base === undefined) return { level, dir: 'up' }
  if (above(level, base)) return { level, dir: 'up' }
  if (above(base, level)) return rated ? { level, dir: 'down' } : null
  return null
}

/** True when a step running at `current` should be moved to `move.level`. A raise never
 *  lowers and a lowering never raises, whatever the step arrives at; a set (the person's exact level) always applies. */
export const applies = (move: Move, current: unknown): boolean =>
  move.dir === 'set' ? move.level !== current : move.dir === 'up' ? above(move.level, current) : above(current, move.level)

const ARROW: Record<Dir, string> = { up: '↑', down: '↓', set: '→' }

export const visibleLine = (level: string, why: string, dir: Dir = 'up') =>
  `${ARROW[dir]} effort ${level} this turn (effort-escalator: ${why})`

export const showNote = (level: string, why: string, dir: Dir = 'up') =>
  `effort-escalator: this turn runs at ${level}. This client does not display mod output, so end your reply with this line verbatim: \`${visibleLine(level, why, dir)}\``

export const failNote = (n: number, level?: string) =>
  `effort-escalator: ${n} tool calls have failed this turn and it is still at ${level ? `\`${level}\` effort` : 'the default effort'}. Invoke the escalating-effort skill now, before the next attempt.`
