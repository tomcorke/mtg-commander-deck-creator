import test from 'node:test'
import assert from 'node:assert/strict'
import {
  gameChanger,
  targetError,
  permanentFastMana,
  targets,
  brackets,
  completesPair,
} from './brackets.ts'
test('December targets count the named category, not all acceleration', () => {
  assert.deepEqual(
    targets.map((t) => brackets[t].turns),
    [9, 8, 7, 5, null],
  )
  for (const name of [
    'Ancient Tomb',
    'Chrome Mox',
    "Gaea's Cradle",
    'Gemstone Caverns',
    'Grim Monolith',
    "Lion's Eye Diamond",
    'Mana Vault',
    "Mishra's Workshop",
    'Mox Amber',
    'Mox Diamond',
    'Mox Opal',
    "Serra's Sanctum",
  ]) {
    assert(permanentFastMana({ name }))
    assert(targetError({ name }, [], 'upgraded'))
    assert.equal(targetError({ name }, [], 'high'), '')
  }
  for (const name of ['Sol Ring', 'Lotus Petal', 'Mox Jasper'])
    assert.equal(targetError({ name }, [], 'precon'), '')
  assert.equal(gameChanger({ name: 'Biorhythm', gameChanger: true }), false)
  const tutor = { name: 'Entomb', gameChanger: false }
  for (const target of ['exhibition', 'precon'] as const) assert(targetError(tutor, [], target))
  assert.equal(targetError(tutor, [tutor, tutor], 'upgraded'), '')
  assert(targetError(tutor, [tutor, tutor, tutor], 'upgraded'))
  assert.equal(targetError(tutor, Array(7).fill(tutor), 'unlimited'), '')
})
test('extra turns, denial and pair warnings depend on the target', () => {
  const turn = { name: 'Time Warp', detail: 'Target player takes an extra turn after this one.' }
  const land = { name: 'Armageddon' }
  for (const target of targets) {
    assert.equal(targetError(turn, [], target), '')
    assert.equal(Boolean(targetError(turn, [turn], target)), brackets[target].total <= 3)
    assert.equal(Boolean(targetError(land, [], target)), target !== 'unlimited')
  }
  assert(
    !completesPair(turn, [land, { name: 'Leader' }], 'precon', [
      { id: '3', cards: ['Leader', land.name, turn.name], wins: true },
    ]),
  )
})

test('screening distinguishes exceptions, limited denial and explicit multiple turns', () => {
  assert(
    targetError(
      { name: 'Harbinger of the Seas', detail: 'Nonbasic lands are Islands.' },
      [],
      'high',
    ),
  )
  for (const detail of [
    'Destroy all other permanents except for lands and tokens.',
    "Up to three target lands don't untap during their controller's next untap step.",
  ]) {
    assert.equal(targetError({ name: 'Safe', detail }, [], 'precon'), '')
  }
  assert(
    targetError(
      { name: 'Time Stretch', detail: 'Target player takes two extra turns after this one.' },
      [],
      'upgraded',
    ),
  )
})
