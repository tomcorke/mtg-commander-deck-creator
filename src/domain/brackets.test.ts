import test from 'node:test'
import assert from 'node:assert/strict'
import {
  filterSettings,
  editFilters,
  powerChoice,
  powerFilters,
  isPowerTarget,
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

test('bracket limits follow Power and relaxing any required filter keeps the rest in Custom', () => {
  assert.equal(filterSettings('precon').excludeGameChangers, true)
  assert.equal(filterSettings('upgraded').limitGameChangers, true)
  assert.deepEqual(powerFilters('high'), {
    total: 6,
    fast: 3,
    denial: true,
    turns: false,
    pairs: false,
  })
  for (const target of targets) {
    const original = powerFilters(target)
    for (const [key, value] of Object.entries(original)) {
      if (value === null || value === false) continue
      const filters = { ...original, [key]: value === true ? false : null }
      const settings = editFilters(target, filters)
      const saved = JSON.parse(JSON.stringify(settings.powerTarget))
      assert(isPowerTarget(saved))
      assert.equal(powerChoice(saved), 'custom')
      assert.deepEqual(powerFilters(saved), filters)
    }
  }
})
test('Custom releases the selected cap without relaxing other filters or restoring a bracket', () => {
  const settings = editFilters('upgraded', { ...powerFilters('upgraded'), total: null })
  assert.equal(settings.limitGameChangers, false)
  const card = { name: 'Entomb' }
  assert.equal(targetError(card, [card, card, card], settings.powerTarget), '')
  assert(targetError({ name: 'Chrome Mox' }, [], settings.powerTarget))
  assert(targetError({ name: 'Armageddon' }, [], settings.powerTarget))
  assert.equal(
    powerChoice(editFilters(settings.powerTarget, powerFilters('upgraded')).powerTarget),
    'custom',
  )
  assert.equal(
    powerChoice(editFilters('high', { ...powerFilters('high'), total: 3 }).powerTarget),
    'high',
  )
  assert(!isPowerTarget({ base: 'precon', custom: false, filters: powerFilters('unlimited') }))
})
