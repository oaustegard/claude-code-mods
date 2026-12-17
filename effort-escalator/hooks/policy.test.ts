import { expect, test } from 'claude-code/testing'

import { above, applies, decide, EFFORT, failNote, floorOf, jevCall, override, parseJev, plan, planOverride, showNote, tierOf, visibleLine } from './policy'

const p = (routine: number, moderate: number, hard: number, trivial = 0) => ({ trivial, routine, moderate, hard })

test('a confident rating is the answer, routine included; doubt stays', () => {
  expect(decide(p(0.05, 0.1, 0.85))).toBe('hard')
  expect(decide(p(0.1, 0.85, 0.05))).toBe('moderate')
  expect(decide(p(0.85, 0.1, 0.05))).toBe('routine')
  expect(decide(p(0.45, 0.3, 0.25))).toBe(null)
  // This session's first prompt (2026-12-15, default high): not sure enough to lower.
  expect(decide(p(0.65, 0.34, 0.01))).toBe(null)
})

test('a split between moderate and hard stays at the default', () => {
  // From a sample of real prompts: "Could we use it to play doom?" and similar discussion split this way.
  expect(decide(p(0.3, 0.3, 0.4))).toBe(null)
  expect(decide(p(0.05, 0.5, 0.45))).toBe(null)
})

test('trivial is a rating of its own, and a trivial/routine split counts as routine', () => {
  expect(decide(p(0.1, 0.05, 0, 0.85))).toBe('trivial')
  expect(decide(p(0.45, 0.05, 0, 0.5))).toBe('routine')
  expect(decide(p(0.3, 0.3, 0, 0.4))).toBe(null)
})

test('the bar is 0.8', () => {
  expect(decide(p(0.16, 0.8, 0.04))).toBe('moderate')
  expect(decide(p(0.1, 0.12, 0.78))).toBe(null)
  expect(decide(p(0.8, 0.15, 0.05))).toBe('routine')
})

test('on Opus (and an unknown model) plan moves a turn up or down from the default, never to where it is', () => {
  expect(plan('hard', 'low', 'opus')).toEqual({ level: 'xhigh', dir: 'up' })
  expect(plan('routine', 'high', 'opus')).toEqual({ level: 'medium', dir: 'down' })
  expect(plan('moderate', 'xhigh', 'opus')).toEqual({ level: 'high', dir: 'down' })
  expect(plan('moderate', 'max', 'opus')).toEqual({ level: 'high', dir: 'down' })
  expect(plan('routine', 'medium', 'opus')).toBe(null)
  expect(plan('moderate', 'high', 'opus')).toBe(null)
  expect(plan(null, 'high', 'opus')).toBe(null)
  expect(plan('hard', 'high')).toEqual({ level: 'xhigh', dir: 'up' })
})

test('the same rating needs less effort on a stronger model', () => {
  expect(plan('moderate', 'high', 'fable')).toEqual({ level: 'medium', dir: 'down' })
  expect(plan('hard', 'high', 'fable')).toBe(null)
  expect(plan('moderate', 'high', 'sonnet')).toEqual({ level: 'xhigh', dir: 'up' })
  expect(plan('routine', 'high', 'haiku')).toBe(null)
  expect(plan('hard', 'high', 'haiku')).toEqual({ level: 'max', dir: 'up' })
  // Each row rises with the rating, and no row needs more than a weaker tier's row at the same rating.
  const tiers = ['fable', 'opus', 'sonnet', 'haiku'] as const
  for (const r of ['trivial', 'routine', 'moderate', 'hard'] as const)
    for (let i = 1; i < tiers.length; i++) expect(above(EFFORT[tiers[i - 1]][r], EFFORT[tiers[i]][r])).toBe(false)
  for (const t of tiers) {
    expect(above(EFFORT[t].trivial, EFFORT[t].routine)).toBe(false)
    expect(above(EFFORT[t].routine, EFFORT[t].moderate)).toBe(false)
    expect(above(EFFORT[t].moderate, EFFORT[t].hard)).toBe(false)
  }
})

test('the floor is the trivial level, and an unrated turn is lifted to the routine level', () => {
  expect(floorOf('opus')).toBe('low')
  expect(floorOf('fable')).toBe('low')
  expect(floorOf('haiku')).toBe('medium')
  expect(plan('trivial', 'high', 'opus')).toEqual({ level: 'low', dir: 'down' })
  expect(plan('trivial', 'high', 'haiku')).toEqual({ level: 'medium', dir: 'down' })
  expect(plan('routine', 'low', 'opus')).toEqual({ level: 'medium', dir: 'up' })
  expect(plan(null, 'low', 'opus')).toEqual({ level: 'medium', dir: 'up' })
  expect(plan('routine', 'xhigh', 'opus')).toEqual({ level: 'medium', dir: 'down' })
  expect(plan('routine', 'low', 'fable')).toBe(null)
  expect(plan(null, 'medium', 'haiku')).toEqual({ level: 'high', dir: 'up' })
})

test('tierOf reads a model id, and anything unknown is Opus', () => {
  expect(tierOf('claude-fable-5-2')).toBe('fable')
  expect(tierOf('claude-haiku-5-5')).toBe('haiku')
  expect(tierOf('claude-opus-5-5[1m]')).toBe('opus')
  expect(tierOf('gpt-9')).toBe('opus')
  expect(tierOf(undefined)).toBe('opus')
})

test('with the default unseen, plan only raises', () => {
  expect(plan('moderate', undefined)).toEqual({ level: 'high', dir: 'up' })
  expect(plan('routine', undefined)).toEqual({ level: 'medium', dir: 'up' })
  expect(applies({ level: 'medium', dir: 'up' }, 'high')).toBe(false)
})

test('a raise never lowers a step and a lowering never raises one', () => {
  expect(applies({ level: 'xhigh', dir: 'up' }, 'low')).toBe(true)
  expect(applies({ level: 'xhigh', dir: 'up' }, 'max')).toBe(false)
  expect(applies({ level: 'low', dir: 'down' }, 'high')).toBe(true)
  expect(applies({ level: 'low', dir: 'down' }, 'low')).toBe(false)
  expect(applies({ level: 'high', dir: 'down' }, 'low')).toBe(false)
})

test('above ranks levels', () => {
  expect(above('xhigh', 'low')).toBe(true)
  expect(above('high', 'xhigh')).toBe(false)
  expect(above('xhigh', 'xhigh')).toBe(false)
  expect(above('xhigh', undefined)).toBe(true)
})

test('jevCall prefers TypeSafe, falls back to the gateway, else null', () => {
  const ts = jevCall({ typesafeKey: 'k', cfAccount: 'a', cfToken: 't' }, 'fix it', 'prior')!
  expect(ts.gateway).toBe(false)
  expect(Object.keys(JSON.parse(ts.body).questions.effort.criteria)).toEqual(['trivial', 'routine', 'moderate', 'hard'])
  expect(JSON.parse(ts.body).state.previous_assistant_reply).toBe('prior')
  const gw = jevCall({ cfAccount: 'a', cfToken: 't', cfGateway: 'g' }, 'fix it', null)!
  expect(gw.gateway).toBe(true)
  expect(gw.headers['cf-aig-gateway-id']).toBe('g')
  expect(jevCall({}, 'fix it', null)).toBe(null)
})

test('parseJev reads both transports and refuses a bad shape', () => {
  const answers = { effort: { probabilities: { trivial: 0, routine: 0.1, moderate: 0.2, hard: 0.7 } } }
  expect(parseJev(JSON.stringify({ answers }), false).hard).toBe(0.7)
  expect(parseJev(JSON.stringify({ result: { result: { answers } } }), true).routine).toBe(0.1)
  expect(() => parseJev('{"answers":{}}', false)).toThrow()
  expect(() => parseJev('not json', false)).toThrow()
})

test('the notes name the line the model is to show', () => {
  expect(showNote('xhigh', 'Jev 0.81')).toContain(visibleLine('xhigh', 'Jev 0.81'))
  expect(visibleLine('xhigh', 'Jev 0.81')).toStartWith('↑ effort xhigh')
  expect(showNote('low', 'Jev 0.9', 'down')).toContain('`↓ effort low this turn (effort-escalator: Jev 0.9)`')
  expect(failNote(2)).toContain('escalating-effort')
  expect(failNote(2, 'low')).toContain('still at `low` effort')
})

test('asking for more effort in words rates the turn hard and only raises', () => {
  for (const s of ['we need to try harder on this', 'Think harder.', 'please think hard about it', 'dig deeper', 'ultrathink', 'put more effort in'])
    expect(override(s)).toEqual({ rating: 'hard' })
  for (const s of ['this is harder than it looks', 'the hard drive is full', 'what branch am I on?']) expect(override(s)).toBe(null)
  expect(planOverride({ rating: 'hard' }, 'high', 'opus')).toEqual({ level: 'xhigh', dir: 'up' })
  expect(planOverride({ rating: 'hard' }, 'medium', 'fable')).toEqual({ level: 'high', dir: 'up' })
  expect(planOverride({ rating: 'hard' }, 'max', 'opus')).toBe(null)
  expect(planOverride({ rating: 'hard' }, 'high', 'fable')).toBe(null)
})

test('#effort sets an exact level either way', () => {
  expect(override('fix it #effort max')).toEqual({ level: 'max' })
  expect(override('#effort: Low just rename it')).toEqual({ level: 'low' })
  expect(override('#effort turbo')).toBe(null)
  expect(planOverride({ level: 'max' }, 'high')).toEqual({ level: 'max', dir: 'up' })
  expect(planOverride({ level: 'low' }, 'high')).toEqual({ level: 'low', dir: 'down' })
  expect(planOverride({ level: 'low' }, undefined)).toEqual({ level: 'low', dir: 'set' })
  expect(applies({ level: 'low', dir: 'set' }, 'high')).toBe(true)
  expect(applies({ level: 'max', dir: 'set' }, 'high')).toBe(true)
  expect(planOverride({ level: 'high' }, 'high')).toBe(null)
})
