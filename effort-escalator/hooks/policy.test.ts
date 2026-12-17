import { expect, test } from 'claude-code/testing'

import { above, applies, decide, failNote, jevCall, parseJev, plan, showNote, visibleLine, FLOOR } from './policy'

const p = (low: number, high: number, xhigh: number) => ({ low, high, xhigh })

test('a confident level is the answer, low included; doubt stays', () => {
  expect(decide(p(0.05, 0.1, 0.85))).toBe('xhigh')
  expect(decide(p(0.1, 0.85, 0.05))).toBe('high')
  expect(decide(p(0.85, 0.1, 0.05))).toBe('low')
  expect(decide(p(0.45, 0.3, 0.25))).toBe(null)
  // This session's first prompt (2026-12-15, default high): not sure enough to lower.
  expect(decide(p(0.65, 0.34, 0.01))).toBe(null)
})

test('a split between high and xhigh stays at the default', () => {
  // From a sample of real prompts: "Could we use it to play doom?" and similar discussion split this way.
  expect(decide(p(0.3, 0.3, 0.4))).toBe(null)
  expect(decide(p(0.05, 0.5, 0.45))).toBe(null)
})

test('the bar is 0.8', () => {
  expect(decide(p(0.16, 0.8, 0.04))).toBe('high')
  expect(decide(p(0.1, 0.12, 0.78))).toBe(null)
  expect(decide(p(0.8, 0.15, 0.05))).toBe('low')
})

test('plan moves a turn up or down from the default, never to where it is', () => {
  expect(plan('xhigh', 'low')).toEqual({ level: 'xhigh', dir: 'up' })
  expect(plan('low', 'high')).toEqual({ level: 'medium', dir: 'down' })
  expect(plan('high', 'xhigh')).toEqual({ level: 'high', dir: 'down' })
  expect(plan('high', 'max')).toEqual({ level: 'high', dir: 'down' })
  expect(plan('low', 'medium')).toBe(null)
  expect(plan('high', 'high')).toBe(null)
  expect(plan(null, 'high')).toBe(null)
})

test('no turn runs below the floor: a low rating or a low default is lifted to medium', () => {
  expect(FLOOR).toBe('medium')
  expect(plan('low', 'low')).toEqual({ level: 'medium', dir: 'up' })
  expect(plan(null, 'low')).toEqual({ level: 'medium', dir: 'up' })
  expect(plan('low', 'xhigh')).toEqual({ level: 'medium', dir: 'down' })
})

test('with the default unseen, plan only raises', () => {
  expect(plan('high', undefined)).toEqual({ level: 'high', dir: 'up' })
  expect(plan('low', undefined)).toEqual({ level: 'medium', dir: 'up' })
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
  expect(JSON.parse(ts.body).state.previous_assistant_reply).toBe('prior')
  const gw = jevCall({ cfAccount: 'a', cfToken: 't', cfGateway: 'g' }, 'fix it', null)!
  expect(gw.gateway).toBe(true)
  expect(gw.headers['cf-aig-gateway-id']).toBe('g')
  expect(jevCall({}, 'fix it', null)).toBe(null)
})

test('parseJev reads both transports and refuses a bad shape', () => {
  const answers = { effort: { probabilities: { low: 0.1, high: 0.2, xhigh: 0.7 } } }
  expect(parseJev(JSON.stringify({ answers }), false).xhigh).toBe(0.7)
  expect(parseJev(JSON.stringify({ result: { result: { answers } } }), true).low).toBe(0.1)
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
