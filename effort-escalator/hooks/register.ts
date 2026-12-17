import type { EngineInterface as Engine, Register } from 'claude-code'

import { applies, decide, decideAsk, exactLevel, FAIL_MAX, failNote, jevCall, OPT_OUT, parseJev, planAsked, planExact, showNote, tierOf, TIMEOUT_MS } from './policy'
import type { JevAnswer, Move } from './policy'

// Entrypoints with no person at the prompt, as model-advisor reads them.
const NO_HUMAN = /^(remote_trigger|sdk)/

const SKILL = 'escalating-effort'
const LOG = '/tmp/effort-escalator.log'

// Module state for the main loop only; a reload mid-turn drops a move.
type Planned = Move & { why: string }
let pending: Planned | undefined // decided at prompt.submit, applied at the next step
let moved: (Planned & { turnId: string }) | undefined
let currentTurn: string | undefined
// The session's default effort: what a turn's first request arrives at, before any skill layer
// or move. Unknown until the first turn has run; /effort or the app's picker changes it.
let base: string | undefined
let failures = 0
let nudged = false
let lastEffort: string | undefined
const lines: string[] = []

async function log($: Engine, msg: string) {
  lines.push(`${new Date().toISOString()} ${msg}`)
  try {
    await $.fs.write(LOG, lines.slice(-500).join('\n') + '\n')
  } catch {
    /* the log is for checking; its failure changes nothing */
  }
}

const show = ($: Engine) =>
  $.ui.status(
    lastEffort === undefined
      ? undefined
      : moved
        ? `effort ${lastEffort} ${{ up: '↑', down: '↓', set: '→' }[moved.dir]} this turn`
        : `effort ${lastEffort}`,
  )

async function rate($: Engine, text: string): Promise<JevAnswer> {
  const msgs = await $.session.messages()
  const reply = [...msgs].reverse().find(m => m.role === 'assistant' && m.text.trim() !== '')?.text ?? null
  const call = jevCall(
    {
      typesafeKey: await $.env.get('TYPESAFE_API_KEY'),
      cfAccount: await $.env.get('CF_ACCOUNT_ID'),
      cfToken: await $.env.get('CF_API_TOKEN'),
      cfGateway: await $.env.get('CF_GATEWAY_ID'),
    },
    text,
    reply,
  )
  if (!call) throw new Error('no Jev transport (TYPESAFE_API_KEY or CF_ACCOUNT_ID+CF_API_TOKEN)')
  const res = await Promise.race([
    $.http.fetch(call.url, { method: 'POST', headers: call.headers, body: call.body }),
    $.clock.sleep(TIMEOUT_MS).then(() => {
      throw new Error(`timeout after ${TIMEOUT_MS} ms`)
    }),
  ])
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${res.text.slice(0, 120)}`)
  return parseJev(res.text, call.gateway)
}

// Off when the person turned it off, or when no person is at the prompt: headless children
// (`claude -p`, the SDK, Routines) set their own effort, and a script that asks for `--effort low`
// gets low. Moving them broke an experiment that used Haiku at low effort (2026-12-16).
async function silent($: Engine): Promise<boolean> {
  if ((await $.env.get('EFFORT_ESCALATOR'))?.toLowerCase() === 'off') return true
  return NO_HUMAN.test((await $.env.get('CLAUDE_CODE_ENTRYPOINT')) ?? '')
}

export const register: Register = on => {
  // Rate each prompt that starts a turn and move it toward Jev's level, up or down from the
  // default; a move lands only on a request that carries new input.
  on('prompt.submit', async ($, e, next) => {
    if (e.command || e.isMeta || e.turnId !== undefined || e.text.includes(OPT_OUT)) return next(e)
    if (await silent($)) return next(e)
    const exact = exactLevel(e.text)
    if (exact) {
      const tier = tierOf(await $.session.model())
      const move = planExact(exact, base)
      await log($, `#effort ${exact} tier=${tier} base=${base ?? '?'} -> ${move ? `${move.dir} ${move.level}` : 'stay'}`)
      if (!move) return next(e)
      const why = `#effort ${exact}`
      pending = { ...move, why }
      return next({ ...e, context: [...(e.context ?? []), showNote(move.level, why, move.dir)] })
    }
    try {
      const t0 = Date.now()
      const { effort: p, asks: q } = await rate($, e.text)
      const tier = tierOf(await $.session.model())
      const rated = decide(p)
      const ask = decideAsk(q)
      const move = planAsked(ask, rated, base, tier)
      const ps = [...Object.entries(p), ...Object.entries(q)].map(([k, v]) => `${k}=${v.toFixed(2)}`).join(' ')
      const verdict = move ? `${move.dir} ${move.level}` : 'stay'
      await log($, `jev ${ps} tier=${tier} base=${base ?? '?'} -> ${verdict} (${Date.now() - t0} ms) prompt=${JSON.stringify(e.text.slice(0, 60))}`)
      if (!move) return next(e)
      // With no confident rating and no request, the move is a lift to the tier's routine level.
      const why =
        ask !== 'none'
          ? `${tier}, asked for ${ask} effort, Jev ${q[ask].toFixed(2)}`
          : rated
            ? `${tier} ${rated}, Jev ${p[rated].toFixed(2)}`
            : `${tier} unrated, lifted to ${move.level}`
      pending = { ...move, why }
      return next({ ...e, context: [...(e.context ?? []), showNote(move.level, why, move.dir)] })
    } catch (err) {
      await log($, `jev failed: ${err}`)
      return next(e)
    }
  }).catch(($, e, next) => next(e))

  on('turn.step', async function* ($, e, next) {
    if (e.agentId !== undefined) return yield* next(e)
    if (currentTurn !== e.turnId) {
      currentTurn = e.turnId
      failures = 0
      nudged = false
      if (e.effort !== undefined) base = String(e.effort)
    }
    if (pending) {
      moved = { turnId: e.turnId, ...pending }
      pending = undefined
    }
    const here = moved?.turnId === e.turnId ? moved : undefined
    const step = here && applies(here, e.effort) ? { ...e, effort: here.level } : e
    lastEffort = step.effort === undefined ? undefined : String(step.effort)
    show($)
    if (here) await log($, `step ${e.index} turn=${e.turnId} in=${e.effort} out=${lastEffort}`)
    return yield* next(step)
  })

  // The skill raises a turn mid-way (its text is new input), a lowered one included; mark it and
  // ask for the visible line.
  on('tool.call', { tool: 'Skill' }, async ($, e, next) => {
    const ran = await next(e)
    const name = String(e.skill ?? '').split(':').pop()
    if (name !== SKILL || ran.deny !== undefined || e.agentId !== undefined || !currentTurn) return ran
    if (await silent($)) return ran
    moved = { turnId: currentTurn, level: 'xhigh', dir: 'up', why: 'skill' }
    $.ui.toast('Effort raised to xhigh for the rest of this turn')
    show($)
    await log($, `skill ${name} raised turn=${currentTurn}`)
    return { ...ran, context: [...(ran.context ?? []), showNote('xhigh', 'skill')] }
  }).catch(($, e, next) => next(e))

  // Count failed tool calls; past FAIL_MAX in a turn not raised (at the default or lowered), tell
  // the model to escalate.
  // A permission denial is not a failure: the workspace rule is to stop on one, not to try harder.
  on('tool.call', async ($, e, next) => {
    const ran = await next(e)
    if (e.agentId !== undefined || e.tool === 'Skill') return ran
    if (ran.deny !== undefined || ran.isError !== true) return ran
    failures += 1
    if (failures < FAIL_MAX || nudged || (moved?.turnId === currentTurn && (moved.dir !== 'down' || moved.why.startsWith('#effort')))) return ran
    if (await silent($)) return ran
    nudged = true
    await log($, `nudge after ${failures} failures turn=${currentTurn} last=${e.tool}`)
    return { ...ran, context: [...(ran.context ?? []), failNote(failures, lastEffort)] }
  }).catch(($, e, next) => next(e))

  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    if (e.agentId === undefined && moved) {
      await log($, `turn.complete turn=${moved.turnId} ${moved.dir} level=${moved.level} why=${moved.why}`)
      moved = undefined
      show($)
    }
    return r
  })
}
