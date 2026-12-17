import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { toCard, type Card, type ScryfallCard } from './card-model.ts'
import { excludedByOptions, releasedBy, toRecommendationCard } from './recommendation-sources.ts'
import type { RecommendationStyle } from './recommendation-types.ts'
import {
  explainCard,
  prepareCandidates,
  recommend,
  seededShuffle,
  type RecommendState,
} from '../recommendations.ts'

const card = (name: string, options: { price?: string; type?: string; reason?: string } = {}) =>
  ({
    ...toCard(
      {
        name,
        type_line: options.type ?? 'Artifact',
        color_identity: [],
        set: 'tst',
        collector_number: '1',
        oracle_text: '',
        cmc: 2,
        legalities: { commander: 'legal' },
      },
      options.reason ?? 'Commander synergy',
    ),
    price: options.price,
  }) as Card

const pool = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot'].map((name) => card(name))

const state = (overrides: Partial<RecommendState> = {}): RecommendState => ({
  commander: 'Commander',
  identity: [],
  pool,
  deck: [],
  sideboard: [],
  ignoredCards: [],
  deferredCards: [],
  batchNumber: 1,
  preferenceScores: {},
  theme: '',
  activeSubThemes: [],
  recommendationStyle: 'balanced',
  prioritizeDeckHealth: true,
  includeCreature: false,
  maxPrice: null,
  collectionMode: 'none',
  collectionSets: [],
  ...overrides,
})

const deepFreeze = <T>(value: T): T => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const child of Object.values(value)) deepFreeze(child)
  }
  return value
}

test('High power ranks a card that completes a known combo higher; lower powers exclude known winning pairs', () => {
  const deck = [card('Commander'), card('Altar')]
  const comboLinks = [
    { id: 'altar-foxtrot', cards: ['Altar', 'Foxtrot'], wins: true },
    { id: 'altar-echo-foxtrot', cards: ['Altar', 'Echo', 'Foxtrot'], wins: false },
  ]
  const input = state({ deck, comboLinks })
  const results = (['precon', 'upgraded', 'high'] as const).map((powerTarget) =>
    recommend(deepFreeze(structuredClone({ ...input, powerTarget }))),
  )
  const combo = (result: (typeof results)[number], name: string) =>
    result.scores.find((score) => score.name === name)!.breakdown.combo
  for (const result of results.slice(0, 2)) {
    assert(!result.queue.some((card) => card.name === 'Foxtrot'))
    assert(result.exclusions.some((entry) => entry.name === 'Foxtrot' && entry.reason === 'power'))
  }
  assert.equal(combo(results[2], 'Foxtrot'), 7)
  // Echo needs Foxtrot too, so it completes nothing yet.
  assert.equal(combo(results[2], 'Echo'), 0)
  assert.notEqual(results[0].batch[0].name, 'Foxtrot')
  assert.equal(results[2].batch[0].name, 'Foxtrot')
  assert(results[2].scores.find(({ name }) => name === 'Foxtrot')!.codes.includes('combo'))
  // Two combos at once reach the cap; replay gives the same queue.
  const both = state({
    deck: [...deck, card('Echo')],
    pool: pool.filter(({ name }) => name !== 'Echo'),
    comboLinks,
    powerTarget: 'high',
  })
  assert.equal(combo(recommend(both), 'Foxtrot'), 10)
  assert.deepEqual(recommend(both), recommend(structuredClone(both)))
  assert.deepEqual(
    recommend({ ...input, powerTarget: 'high', comboLinks: [] }).queue,
    recommend({ ...input, powerTarget: 'precon', comboLinks: [] }).queue,
  )
  // A fresh build ranks its first batch before the commander joins the deck.
  const fresh = recommend(
    state({
      comboLinks: [{ id: 'commander-foxtrot', cards: ['Commander', 'Foxtrot'], wins: true }],
      powerTarget: 'high',
    }),
  )
  const lower = recommend(
    state({
      powerTarget: 'upgraded',
      comboLinks: [{ id: 'commander-foxtrot', cards: ['Commander', 'Foxtrot'], wins: true }],
    }),
  )
  assert(lower.exclusions.some((entry) => entry.name === 'Foxtrot'))
  assert.equal(combo(fresh, 'Foxtrot'), 7)
  assert.equal(fresh.batch[0].name, 'Foxtrot')
})

test('High power ranks a combo that wins the game above combos that do not (#569)', () => {
  const deck = [card('Commander'), card('Altar'), card('Bravo')]
  const link = (id: string, cards: string[], wins: boolean) => ({ id, cards, wins })
  const result = recommend(
    state({
      deck,
      pool: pool.filter(({ name }) => name !== 'Bravo'),
      powerTarget: 'high',
      comboLinks: [
        // Delta completes two combos that do not end the game; Foxtrot completes one that does.
        link('altar-delta', ['Altar', 'Delta'], false),
        link('bravo-delta', ['Bravo', 'Delta'], false),
        link('altar-echo', ['Altar', 'Echo'], false),
        link('altar-foxtrot', ['Altar', 'Foxtrot'], true),
      ],
    }),
  )
  const combo = (name: string) =>
    result.scores.find((score) => score.name === name)!.breakdown.combo
  assert.deepEqual(['Echo', 'Delta', 'Foxtrot'].map(combo), [3, 6, 7])
  assert.deepEqual(
    result.batch.slice(0, 3).map(({ name }) => name),
    ['Foxtrot', 'Delta', 'Echo'],
  )
  // A winning combo plus any other reaches the cap.
  const both = recommend(
    state({
      deck,
      pool: pool.filter(({ name }) => name !== 'Bravo'),
      powerTarget: 'high',
      comboLinks: [
        link('altar-foxtrot', ['Altar', 'Foxtrot'], true),
        link('bravo-foxtrot', ['Bravo', 'Foxtrot'], false),
      ],
    }),
  )
  assert.equal(both.scores.find(({ name }) => name === 'Foxtrot')!.breakdown.combo, 10)
})

test('power targets change utility ranking independently of priority without removing functional options', () => {
  const slow = {
    ...card('Slow draw', { reason: 'Creature synergy' }),
    manaValue: 6,
    manaCost: '{6}',
    detail: 'Draw two cards.',
  }
  const cheap = {
    ...card('Cheap draw', { reason: 'Popular inclusion' }),
    manaValue: 2,
    manaCost: '{2}',
    detail: 'Draw two cards.',
  }
  const input = state({
    pool: [slow, cheap, ...pool.map((card) => ({ ...card, reason: 'Popular inclusion' }))],
    deck: [card('Source', { type: 'Land' })],
    deckTargets: { lands: 1, ramp: 0, draw: 0, removal: 0, wipes: 0 },
    prioritizeDeckHealth: false,
    recommendationStyle: 'competitive',
  })
  const results = (['precon', 'upgraded', 'high'] as const).map((powerTarget) =>
    recommend({ ...input, powerTarget }),
  )
  assert.equal(results[0].batch[0].name, 'Slow draw')
  assert.equal(results[1].batch[0].name, 'Slow draw')
  assert.equal(results[2].batch[0].name, 'Cheap draw')
  assert.deepEqual(
    results.map(
      (result) => result.scores.find(({ name }) => name === slow.name)!.breakdown.powerFitPenalty,
    ),
    [0, -3, -8],
  )
  for (const result of results) {
    assert.equal(result.exclusions.length, 0)
    assert.equal(result.queue.length, input.pool.length)
  }
  for (const recommendationStyle of ['thematic', 'fun', 'balanced', 'competitive'] as const) {
    const result = recommend({ ...input, powerTarget: 'high', recommendationStyle })
    assert.equal(
      result.scores.find(({ name }) => name === slow.name)!.breakdown.powerFitPenalty,
      -8,
    )
  }
  for (const override of [{ manaCost: '{X}{2}' }, { typeLine: 'Land' }, { detail: '' }]) {
    const result = recommend({
      ...input,
      powerTarget: 'high',
      pool: [{ ...slow, ...override }, ...pool],
    })
    assert.equal(result.scores.find(({ name }) => name === slow.name)!.breakdown.powerFitPenalty, 0)
  }
  const constrained = recommend({
    ...input,
    powerTarget: 'high',
    maxPrice: 1,
    pool: [{ ...cheap, price: '10' }, slow, ...pool],
    ignoredCards: [slow.name],
  })
  assert(!constrained.queue.some(({ name }) => name === slow.name || name === cheap.name))
})

test('the public API needs no React, DOM or Vite modules, so Node scripts can import it', () => {
  const root = dirname(fileURLToPath(import.meta.url))
  const seen = new Set<string>()
  const external = new Set<string>()
  const visit = (file: string) => {
    if (seen.has(file)) return
    seen.add(file)
    const source = readFileSync(file, 'utf8')
    for (const [, kind, specifier] of source.matchAll(
      /^(?:import|export)(\s+type)?[^'"]*from\s+'([^']+)'/gm,
    )) {
      if (kind) continue
      if (specifier.startsWith('.')) visit(resolve(dirname(file), specifier))
      else external.add(specifier)
    }
  }
  visit(resolve(root, '../recommendations.ts'))
  // zod validates card data and runs anywhere.
  assert.deepEqual([...external], ['zod'])
})

test('seeded shuffles are stable permutations', () => {
  const items = Array.from({ length: 20 }, (_, index) => index)
  const first = seededShuffle(items, 'seed')
  assert.deepEqual(seededShuffle(items, 'seed'), first)
  assert.notDeepEqual(seededShuffle(items, 'other'), first)
  assert.deepEqual(
    [...first].sort((left, right) => left - right),
    items,
  )
})

test('release checks and queries use the supplied date', () => {
  const options = {
    excludeGameChangers: false,
    excludeTutors: false,
    excludeExtraTurns: false,
    excludeUnreleased: true,
    powerTarget: 'upgraded' as const,
  }
  const upcoming = {
    name: 'Upcoming',
    type_line: 'Artifact',
    color_identity: [],
    legalities: { commander: 'legal' },
    released_at: '2026-11-01',
  }
  assert.equal(excludedByOptions(upcoming, { ...options, today: '2026-10-31' }), true)
  assert.equal(excludedByOptions(upcoming, { ...options, today: '2026-11-01' }), false)
  assert.equal(releasedBy('2026-10-26'), 'date<=2026-10-26')
  assert.equal(releasedBy(), 'date<=today')
})

const raw = (name: string): ScryfallCard => ({
  name,
  type_line: 'Artifact',
  color_identity: [],
  legalities: { commander: 'legal' },
  cmc: 2,
  released_at: '2026-01-01',
})
const source = (...names: string[]) => ({
  cards: names.map((name) => ({ card: raw(name), reason: 'Test source' })),
})
const preparationOptions = {
  identity: [],
  includeCreature: false,
  collectionMode: 'none' as const,
  collectionSets: [],
  seed: 'pool',
  today: '2026-10-26',
}
const edhrecSnapshot = (names: string[]) => ({
  entries: names.map((name) => ({ name, tag: 'topcards', header: 'Top Cards' })),
  cards: names.map(raw),
})

test('raw preparation preserves source precedence, provenance and deterministic fallback', () => {
  const snapshots = deepFreeze({
    edhrec: edhrecSnapshot(['A', 'B', 'C', 'D']),
    theme: source('E', 'A'),
    mechanic: source('F'),
    roleGap: source('G'),
  })
  const result = prepareCandidates(snapshots, preparationOptions)
  assert.deepEqual(
    result.pool.map(({ name }) => name),
    ['A', 'B', 'C', 'D', 'E', 'F', 'G'],
  )
  assert.equal(result.pool[0].source, 'edhrec')
  assert.equal(result.limited, false)
  const fallback = {
    edhrec: { error: 'Unavailable' },
    fallback: { main: source('A', 'B', 'C', 'D'), mana: source('E', 'F') },
  }
  const first = prepareCandidates(fallback, preparationOptions)
  assert.equal(first.limited, true)
  assert.equal(first.pool.length, 6)
  assert.deepEqual(prepareCandidates(fallback, preparationOptions), first)
  assert.equal(
    prepareCandidates(
      { fallback: { main: { error: 'Failed' }, mana: source() } },
      preparationOptions,
    ).error,
    'Failed',
  )
})

test('raw preparation filters release dates before EDHREC fallback and keeps collection errors', () => {
  const edhrec = edhrecSnapshot(['A', 'B', 'C', 'D'])
  edhrec.cards[0].released_at = '2026-10-27'
  const options = { ...preparationOptions, excludeUnreleased: true }
  assert.equal(prepareCandidates({ edhrec }, options).limited, true)
  assert.equal(prepareCandidates({ edhrec }, { ...options, today: '2026-10-27' }).limited, false)
  const only = { ...options, collectionMode: 'only' as const, collectionSets: ['tst'] }
  assert.match(prepareCandidates({}, { ...only, collectionSets: [] }).error!, /Select at least/)
  assert.equal(prepareCandidates({ collection: { error: 'Down' } }, only).error, 'Down')
  assert.deepEqual(
    prepareCandidates({ edhrec, collection: source('Owned') }, only).pool.map(({ name }) => name),
    ['Owned'],
  )
  assert.equal(
    prepareCandidates(
      { edhrec, collection: { error: 'Down' } },
      { ...only, collectionMode: 'prefer' },
    ).pool.length,
    0,
  )
  assert.equal(
    prepareCandidates({ theme: { error: 'Rate limit', fatal: true } }, options).error,
    'Rate limit',
  )
})

test('recommend is deterministic, leaves frozen input untouched and supports every style', () => {
  for (const style of ['thematic', 'fun', 'balanced', 'competitive'] as RecommendationStyle[]) {
    const input = deepFreeze(state({ recommendationStyle: style }))
    const first = recommend(input)
    assert.deepEqual(recommend(input), first)
    assert.equal(first.queue.length, 6)
    assert.equal(first.batch.length, 4)
    assert.equal(first.scores[0].scoringVersion, 16)
  }
})

test('recommend errors on fewer than four legal cards', () => {
  assert.equal(recommend(state({ pool: pool.slice(0, 3) })).error, 'Too few recommendation cards')
  assert.equal(
    recommend(state({ pool: pool.slice(0, 3), collectionMode: 'only' })).error,
    'Your chosen sets have too few legal cards.',
  )
})

test('recommend reports why cards were left out', () => {
  const priced = [...pool, card('Exact', { price: '5' }), card('Pricey', { price: '5.01' })]
  const result = recommend(
    state({
      pool: priced,
      ignoredCards: ['Alpha'],
      deferredCards: [{ card: pool[1], eligibleBatch: 3 }],
      deck: [{ ...pool[2] }],
      maxPrice: 5,
    }),
  )
  assert.deepEqual(
    result.exclusions.map(({ name, reason }) => [name, reason]),
    [
      ['Alpha', 'ignored'],
      ['Bravo', 'deferred'],
      ['Charlie', 'in-deck'],
      ['Pricey', 'over-price-cap'],
    ],
  )
  assert.ok(result.queue.some(({ name }) => name === 'Exact'))
  assert.equal(result.deferredCards[0].available, true)
})

test('released deferrals rejoin the pool', () => {
  const result = recommend(
    state({ batchNumber: 3, deferredCards: [{ card: pool[1], eligibleBatch: 3 }] }),
  )
  assert.deepEqual(result.deferredCards, [])
  assert.ok(result.queue.some(({ name }) => name === 'Bravo'))
})

test('explainCard covers every outcome', () => {
  const input = state({ ignoredCards: ['Alpha'] })
  assert.deepEqual(explainCard(input, 'Commander'), { status: 'commander' })
  assert.deepEqual(explainCard(input, 'Nowhere'), { status: 'not-in-pool' })
  assert.deepEqual(explainCard(input, 'alpha'), {
    status: 'excluded',
    reason: 'ignored',
    detail: undefined,
  })
  const ranked = explainCard(input, 'Bravo')
  assert.equal(ranked.status, 'ranked')
  assert.equal(ranked.status === 'ranked' && ranked.name, 'Bravo')
})

test('recommendations price their default finish', () => {
  const card = {
    name: 'Foil-only promo',
    type_line: 'Artifact',
    cmc: 1,
    color_identity: [],
    set: 'prm',
    collector_number: '1',
    finishes: ['foil'],
    prices: { usd: null, usd_foil: '12.00' },
  } as ScryfallCard
  const foilOnly = toRecommendationCard(card, 'Commander synergy')
  assert.deepEqual([foilOnly.finish, foilOnly.price], ['foil', '12.00'])
  const both = toRecommendationCard(
    { ...card, finishes: ['foil', 'nonfoil'], prices: { usd: '1.50', usd_foil: '12.00' } },
    'Commander synergy',
  )
  assert.deepEqual([both.finish, both.price], ['nonfoil', '1.50'])
})

test('a fresh pool ranks answers to expected opponents from the first batch (#503)', () => {
  const answer = toCard(
    {
      name: 'Zulu Crypt',
      type_line: 'Artifact',
      color_identity: [],
      set: 'tst',
      collector_number: '2',
      oracle_text: 'When this artifact enters, exile target player’s graveyard.',
      cmc: 2,
      legalities: { commander: 'legal' },
    },
    'Commander synergy',
  )
  const input = state({ pool: [...pool, answer] })
  assert.notEqual(recommend(input).queue[0].name, 'Zulu Crypt')
  const result = recommend({ ...input, opposingStrategies: ['graveyard'] })
  assert.equal(result.queue[0].name, 'Zulu Crypt')
  assert.ok(result.scores[0].codes.includes('opposingAnswers'))
  const explained = explainCard({ ...input, opposingStrategies: ['graveyard'] }, 'Zulu Crypt')
  assert.equal(explained.status === 'ranked' && explained.breakdown.opposingAnswers, 6)
  // An edited target of 0 is already met, so the boost eases (#565).
  const eased = explainCard(
    { ...input, opposingStrategies: ['graveyard'], opposingAnswerTargets: { graveyard: 0 } },
    'Zulu Crypt',
  )
  assert.equal(eased.status === 'ranked' && eased.breakdown.opposingAnswers, 2)
})
