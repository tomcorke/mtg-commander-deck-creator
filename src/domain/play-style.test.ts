import assert from 'node:assert/strict'
import test from 'node:test'
import {
  gameChangersAtLimit,
  matchingPlayStyle,
  playStyleSettings,
  type PlayStyleSettings,
} from './play-style.ts'

test('presets map current preferences without mutating them or claiming a bracket', () => {
  const current: PlayStyleSettings = {
    powerTarget: 'precon',
    recommendationStyle: 'fun',
    excludeGameChangers: true,
    limitGameChangers: false,
    excludeTutors: false,
    excludeExtraTurns: false,
  }
  const original = structuredClone(current)
  assert.deepEqual(playStyleSettings(current, 'casual'), {
    powerTarget: 'precon',
    recommendationStyle: 'thematic',
    excludeGameChangers: true,
    limitGameChangers: false,
    excludeTutors: true,
    excludeExtraTurns: false,
  })
  assert.deepEqual(playStyleSettings(current, 'upgraded'), {
    ...current,
    powerTarget: 'upgraded',
    recommendationStyle: 'balanced',
    excludeGameChangers: false,
    limitGameChangers: true,
    excludeTutors: false,
    excludeExtraTurns: false,
  })
  assert.deepEqual(playStyleSettings(current, 'high'), {
    powerTarget: 'high',
    recommendationStyle: 'competitive',
    excludeGameChangers: false,
    limitGameChangers: false,
    excludeTutors: false,
    excludeExtraTurns: false,
  })
  assert.deepEqual(current, original)
  assert.equal(matchingPlayStyle(current), undefined)
  for (const style of ['exhibition', 'casual', 'upgraded', 'high', 'unlimited'] as const)
    assert.equal(matchingPlayStyle(playStyleSettings(current, style)), style)
  assert.equal(
    matchingPlayStyle({ ...playStyleSettings(current, 'casual'), excludeTutors: false }),
    undefined,
  )
})

test('the Game Changer limit counts Game Changers in the deck', () => {
  const gc = { gameChanger: true }
  assert.equal(gameChangersAtLimit([gc, gc, { gameChanger: false }]), false)
  assert.equal(gameChangersAtLimit([gc, gc, gc]), true)
})
