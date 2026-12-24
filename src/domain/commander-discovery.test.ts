import assert from 'node:assert/strict'
import test from 'node:test'
import { cardNameKey, type ScryfallCard } from './card-model.ts'
import {
  discoverCommanders,
  discoverPartners,
  discoveredCards,
  discoveryNames,
  discoveryQueries,
  filterCommanders,
  orderByDeckCount,
  orderCommanders,
  pickRandomCommander,
  scryfallPageSize,
  type CommanderSort,
} from './commander-discovery.ts'
import { selectableThemes } from './commander-catalog.ts'

/** A search provider answering with `cards` as one complete Scryfall page. */
const onePage =
  <Args extends unknown[]>(search: (...args: Args) => Promise<ScryfallCard[]>) =>
  async (...args: Args) => ({ data: await search(...args), has_more: false })

const card = (name: string, changes: Partial<ScryfallCard> = {}): ScryfallCard => ({
  name,
  oracle_id: name,
  type_line: 'Legendary Creature — Human',
  cmc: 2,
  color_identity: ['W', 'G'],
  legalities: { commander: 'legal' },
  set: 'tst',
  collector_number: '1',
  prints_search_uri: '',
  ...changes,
})

test('combined exact identity/name filters fail closed and deduplicate Oracle identities', () => {
  const good = card('Token leader')
  const cards = [
    good,
    card('Reprint', { oracle_id: good.oracle_id }),
    card('Green only', { color_identity: ['G'] }),
    card('Naya', { color_identity: ['W', 'G', 'R'] }),
    card('Banned', { legalities: { commander: 'banned' } }),
    card('Unknown', { color_identity: undefined } as unknown as Partial<ScryfallCard>),
    card('Unknown mana', { cmc: undefined }),
    card('Not legendary', { type_line: 'Creature' }),
    card('Back-face legend', {
      type_line: 'Land // Legendary Creature',
      card_faces: [
        { name: 'Front', type_line: 'Land' },
        { name: 'Back', type_line: 'Legendary Creature' },
      ],
    }),
  ]
  assert.deepEqual(
    filterCommanders(cards, { theme: 'Tokens', colours: ['G', 'W'], search: 'token' }),
    [good],
  )
  const pool = Array.from({ length: 20 }, (_, n) => ({ card: card(String(n)), reason: 'Test' }))
  assert.deepEqual(orderCommanders(pool), pool, 'search order is kept so pages never repeat')
})

test('Within and Including match colour identity by subset and superset (#482)', async () => {
  const cards = [
    card('Mono black', { color_identity: ['B'] }),
    card('Golgari', { color_identity: ['B', 'G'] }),
    card('Sultai', { color_identity: ['B', 'G', 'U'] }),
    card('Colourless', { color_identity: [] }),
    card('Unknown', { color_identity: undefined } as unknown as Partial<ScryfallCard>),
  ]
  const names = (colourMatch: 'exactly' | 'within' | 'including') =>
    filterCommanders(cards, { theme: '', colours: ['G', 'B'], colourMatch, search: '' }).map(
      ({ name }) => name,
    )
  assert.deepEqual(names('exactly'), ['Golgari'])
  assert.deepEqual(names('within'), ['Mono black', 'Golgari', 'Colourless'])
  assert.deepEqual(names('including'), ['Golgari', 'Sultai'])

  const queries: string[] = []
  const search = onePage(async (query: string) => (queries.push(query), cards))
  for (const colourMatch of ['within', 'including'] as const)
    await discoverCommanders(
      { theme: '', colours: ['G', 'B'], colourMatch, search: '' },
      undefined,
      {
        search,
        hydrate: async () => [],
      },
    )
  assert.match(queries[0], / id<=bg$/)
  assert.match(queries[1], / id>=bg$/)
})

test('every start theme has a bounded query or an expanded curated fallback', () => {
  for (const theme of selectableThemes) {
    if (discoveryQueries[theme]) continue
    assert.ok(discoveryNames(theme).length > 6, theme)
    assert.ok(discoveryNames(theme).length <= 12, theme)
  }
})

test('source labels are honest and name search never bypasses theme/identity', async () => {
  const queries: string[] = []
  const providers = {
    search: onePage(async (query: string) => {
      queries.push(query)
      return [card('Equipment leader')]
    }),
    hydrate: async (identifiers: { name?: string }[]) => {
      assert.ok(identifiers.length <= 12)
      return [card('Token leader'), card('Other colour', { color_identity: ['B'] })]
    },
  }
  const result = await discoverCommanders(
    { theme: 'Tokens', colours: ['G', 'W'], search: 'Token' },
    undefined,
    providers,
  )
  assert.deepEqual(
    result.commanders.map(({ card: c, reason }) => [c.name, reason]),
    [['Token leader', 'Picked for Tokens decks']],
  )
  // The curated list is hydrated, never searched; only its separately labelled broader section is.
  assert.equal(queries.length, 1)
  assert.match(queries[0], /id=gw name:"Token" \(o:token\)$/)
  assert.equal(result.broader?.heading, 'More commanders that mention Tokens')
  queries.length = 0
  const query = await discoverCommanders(
    { theme: 'Equipment', colours: ['G', 'W'], search: 'Equipment leader' },
    undefined,
    providers,
  )
  assert.match(queries[0], /is:commander legal:commander/)
  assert.match(queries[0], /id=gw/)
  assert.match(queries[0], /name:"Equipment leader"/)
  assert.match(queries[0], /o:equipment/)
  assert.equal(query.more, false)
  assert.equal(query.commanders[0].reason, 'Commanders whose rules text mentions Equipment')
  const aborted = new AbortController()
  aborted.abort()
  await assert.rejects(
    discoverCommanders({ theme: 'Tokens', colours: [], search: '' }, aborted.signal, providers),
    { name: 'AbortError' },
  )
})

test('several creature types find commanders for any of them, covering more types first', async () => {
  const queries: string[] = []
  const providers = {
    search: onePage(async (query: string) => {
      queries.push(query)
      return [
        card('Cat leader', { type_line: 'Legendary Creature — Cat', oracle_text: '' }),
        card('Both leader', {
          type_line: 'Legendary Creature — Cat',
          oracle_text: 'Dogs you control get +1/+1.',
        }),
      ]
    }),
    hydrate: async () => [],
  }
  const found = await discoverCommanders(
    { theme: 'Cats', colours: [], search: '', creatureTypes: ['Dogs'] },
    undefined,
    providers,
  )
  assert.match(queries[0], /\(t:"Cat" .*\) or \(t:"Dog" .*\)/)
  assert.deepEqual(
    found.commanders.map(({ card: { name }, reason }) => [name, reason]),
    [
      ['Both leader', 'Covers Cats and Dogs'],
      ['Cat leader', 'Covers Cats'],
    ],
  )
})

test('a search with more Scryfall pages fetches the next one on demand, appending its commanders', async () => {
  const first = Array.from({ length: scryfallPageSize }, (_, n) => card(`Leader ${n}`))
  const second = [card('Leader 0'), card('Late leader', { edhrec_rank: 1 })]
  const requests: [string, number][] = []
  const providers = {
    search: async (query: string, _f?: unknown, _s?: unknown, _o?: string, page = 1) => {
      requests.push([query, page])
      return page === 1
        ? { data: first, has_more: true, total_cards: 177 }
        : { data: second, has_more: false, total_cards: 177 }
    },
    hydrate: async () => first,
  }
  const searched = await discoverCommanders(
    { theme: '', colours: [], search: '', sort: 'popularity' },
    undefined,
    providers,
  )
  assert.equal(searched.more, true)
  assert.equal(searched.total, 177)
  assert.deepEqual(searched.batches, [scryfallPageSize])
  assert.deepEqual(
    searched.commanders.map(({ card: { name } }) => name),
    first.map(({ name }) => name),
  )
  assert.equal(requests.length, 1, 'the first view fetches one page')

  const next = await searched.next!()
  assert.deepEqual(
    requests.map(([, page]) => page),
    [1, 2],
    'one request per further page',
  )
  assert.equal(requests[1][0], requests[0][0])
  assert.equal(next.more, false)
  assert.equal(next.next, undefined)
  assert.deepEqual(next.batches, [scryfallPageSize, 1], 'a repeated commander is not added twice')
  // The new page is ordered on its own and follows earlier commanders, so none of them move.
  assert.deepEqual(
    next.commanders.map(({ card: { name } }) => name),
    [...first.map(({ name }) => name), 'Late leader'],
  )

  const aborted = new AbortController()
  aborted.abort()
  await assert.rejects(searched.next!(aborted.signal), { name: 'AbortError' })

  const curated = await discoverCommanders(
    { theme: 'Tokens', colours: [], search: '' },
    undefined,
    providers,
  )
  assert.equal(curated.more, false)
  assert.equal(curated.next, undefined)
  assert.equal(curated.broader?.more, true, 'a broader search with more pages reports more')
  assert.ok(curated.broader?.next, 'and fetches its next page on demand')
})

test('rules text, Eminence, mana value and set criteria combine with existing filters', async () => {
  const queries: string[] = []
  const edgar = card('Edgar Markov', {
    cmc: 6,
    color_identity: ['W', 'B', 'R'],
    oracle_text: 'Eminence — Whenever you cast another Vampire spell, create a token.',
  })
  const providers = {
    search: onePage(async (query: string) => {
      queries.push(query)
      return [
        edgar,
        card('Keyword only', {
          cmc: 5,
          color_identity: ['W', 'B', 'R'],
          oracle_text: 'Draw a card.',
        }),
      ]
    }),
    hydrate: async () => [edgar, card('Plain', { color_identity: ['W', 'B', 'R'], cmc: 3 })],
  }
  const found = await discoverCommanders(
    {
      theme: '',
      colours: ['R', 'W', 'B'],
      search: '',
      rulesText: 'Eminence',
      maxManaValue: 6,
      sets: ['c17', 'pc17'],
    },
    undefined,
    providers,
  )
  assert.match(queries[0], /id=brw/)
  assert.match(queries[0], /\(o:"Eminence" or kw:"Eminence"\)/)
  assert.match(queries[0], /mv<=6/)
  assert.match(queries[0], /\(e:c17 or e:pc17\)/)
  assert.deepEqual(
    found.commanders.map(({ card: { name } }) => name),
    ['Edgar Markov', 'Keyword only'],
  )

  // Boundary: mana value equal to the maximum stays, one above is dropped.
  assert.deepEqual(
    filterCommanders([edgar], { theme: '', colours: [], search: '', maxManaValue: 6 }),
    [edgar],
  )
  assert.deepEqual(
    filterCommanders([edgar], { theme: '', colours: [], search: '', maxManaValue: 5 }),
    [],
  )
  assert.deepEqual(
    filterCommanders([edgar], { theme: '', colours: [], search: '', rulesText: 'another vampire' }),
    [edgar],
  )

  // Curated themes filter rules text locally, and switch to an exact-name search for sets.
  queries.length = 0
  const curated = await discoverCommanders(
    { theme: 'Tokens', colours: [], search: '', rulesText: 'eminence' },
    undefined,
    providers,
  )
  assert.equal(queries.length, 1, 'only the broader section searches')
  assert.match(queries[0], /\(o:"eminence" or kw:"eminence"\) \(o:token\)$/)
  queries.length = 0
  assert.deepEqual(
    curated.commanders.map(({ card: { name } }) => name),
    ['Edgar Markov'],
  )
  await discoverCommanders(
    { theme: 'Tokens', colours: [], search: '', sets: ['c17'] },
    undefined,
    providers,
  )
  assert.match(queries[0], /\(e:c17\) \(!"[^"]+"( or !"[^"]+")+\)/)
})

test('a chosen sort orders searches on Scryfall and curated lists locally', async () => {
  const orders: (string | undefined)[] = []
  const cards = [
    card('Bravo', { cmc: 3, edhrec_rank: 20, released_at: '2020-01-01' }),
    card('Alpha', { cmc: 5, released_at: '2024-01-01' }),
    card('Charlie', { cmc: 1, edhrec_rank: 10, released_at: '2022-01-01' }),
  ]
  const providers = {
    search: onePage(
      async (_query: string, _fetcher?: unknown, _signal?: unknown, order?: string) => {
        orders.push(order)
        return cards
      },
    ),
    hydrate: async () => cards,
  }
  const names = async (sort?: CommanderSort, theme = '') =>
    (
      await discoverCommanders({ theme, colours: [], search: '', sort }, undefined, providers)
    ).commanders.map(({ card: { name } }) => name)
  assert.deepEqual(await names(), ['Bravo', 'Alpha', 'Charlie'], 'no sort keeps search order')
  assert.deepEqual(await names('popularity'), ['Charlie', 'Bravo', 'Alpha'], 'unranked last')
  assert.deepEqual(await names('name'), ['Alpha', 'Bravo', 'Charlie'])
  assert.deepEqual(await names('manaValue'), ['Charlie', 'Bravo', 'Alpha'])
  assert.deepEqual(await names('newest'), ['Alpha', 'Charlie', 'Bravo'])
  assert.deepEqual(orders, ['edhrec', 'edhrec', 'name', 'cmc', 'released'])
  assert.deepEqual(await names('name', 'Tokens'), ['Alpha', 'Bravo', 'Charlie'], 'curated list')
  assert.equal(orders.length, 6, 'the curated list is not searched; its broader section is')
})

test('popularity by deck count puts known counts first, then keeps EDHREC rank order', () => {
  const counts = new Map([
    ['Brago', 15611],
    ['Atraxa', 46229],
    ['Tie', 15611],
  ])
  // Scryfall's EDHREC rank order: Brago 2340 before Atraxa 2353.
  const pool = ['Unranked one', 'Brago', 'Atraxa', 'Unranked two', 'Tie'].map((name) => ({
    card: card(name),
    reason: 'Test',
  }))
  const order = (suggestions: typeof pool) =>
    orderByDeckCount(suggestions, ({ name }) => counts.get(name)).map(({ card: { name } }) => name)
  assert.deepEqual(order(pool), ['Atraxa', 'Brago', 'Tie', 'Unranked one', 'Unranked two'])
  assert.deepEqual(
    order([
      { ...pool[0], coverage: 2 },
      ...pool.slice(1).map((entry) => ({ ...entry, coverage: 1 })),
    ]),
    ['Unranked one', 'Atraxa', 'Brago', 'Tie', 'Unranked two'],
    'creature-type coverage still leads',
  )
})

test('creature-type coverage still leads a chosen sort', () => {
  const pool = [
    { card: card('Alpha'), reason: 'Test', coverage: 1 },
    { card: card('Bravo'), reason: 'Test', coverage: 2 },
    { card: card('Aardvark'), reason: 'Test', coverage: 1 },
  ]
  assert.deepEqual(
    orderCommanders(pool, 'name').map(({ card: { name } }) => name),
    ['Bravo', 'Aardvark', 'Alpha'],
  )
})

test('a curated theme adds broader rules-text matches in their own section, never as picks', async () => {
  const golgari = { color_identity: ['B', 'G'] }
  const meren = card('Meren of Clan Nel Toth', { ...golgari, oracle_id: 'meren' })
  const mazirek = card('Mazirek, Kraul Death Priest', golgari)
  const queries: string[] = []
  const providers = {
    search: onePage(async (query: string) => {
      queries.push(query)
      return [
        card('Meren of Clan Nel Toth', { ...golgari, oracle_id: 'meren' }),
        card('Savra, Queen of the Golgari', golgari),
        card('Mazirek, Kraul Death Priest', { ...golgari, oracle_id: 'other-printing-id' }),
        card('Korvold, Fae-Cursed King', { color_identity: ['B', 'R', 'G'] }),
        card('Grim Flayer', golgari),
      ]
    }),
    hydrate: async () => [
      meren,
      mazirek,
      card('Yawgmoth, Thran Physician', { color_identity: ['B'] }),
    ],
  }
  const found = await discoverCommanders(
    { theme: 'Sacrifice', colours: ['B', 'G'], search: '' },
    undefined,
    providers,
  )
  assert.deepEqual(
    found.commanders.map(({ card: { name }, reason }) => [name, reason]),
    [
      ['Meren of Clan Nel Toth', 'Picked for Sacrifice decks'],
      ['Mazirek, Kraul Death Priest', 'Picked for Sacrifice decks'],
    ],
  )
  assert.equal(found.broader?.heading, 'More commanders that mention Sacrifice')
  assert.deepEqual(
    found.broader?.commanders.map(({ card: { name }, reason }) => [name, reason]),
    [
      ['Savra, Queen of the Golgari', 'More commanders that mention Sacrifice'],
      ['Grim Flayer', 'More commanders that mention Sacrifice'],
    ],
    'curated picks, matched by Oracle ID or name, and other identities are left out',
  )
  assert.match(queries[0], /^is:commander legal:commander date<=today id=bg \(o:sacrifice\)$/)

  // Creature types keep their own wording; themes without a broader term search nothing.
  const vampires = await discoverCommanders(
    { theme: 'Vampires', colours: [], search: '' },
    undefined,
    providers,
  )
  assert.equal(vampires.broader?.heading, 'More Vampires commanders, or ones that mention them')
  queries.length = 0
  const hug = await discoverCommanders(
    { theme: 'Group hug', colours: [], search: '' },
    undefined,
    providers,
  )
  assert.equal(hug.broader, undefined)
  assert.equal(queries.length, 0)
})

test('random commander draws from loaded results, once per Oracle card, avoiding the last pick', () => {
  const first = card('First')
  const second = card('Second')
  const found = {
    commanders: [{ card: first, reason: '' }],
    more: false,
    broader: {
      heading: '',
      more: false,
      commanders: [
        { card: second, reason: '' },
        { card: first, reason: '' },
      ],
    },
  }
  const cards = discoveredCards(found)
  assert.deepEqual(
    cards.map(({ name }) => name),
    ['First', 'Second'],
  )
  assert.equal(pickRandomCommander(cards, undefined, () => 0.99)?.name, 'Second')
  assert.equal(pickRandomCommander(cards, 'Second', () => 0.99)?.name, 'First')
  assert.equal(pickRandomCommander([first], 'First', () => 0)?.name, 'First')
  assert.equal(
    pickRandomCommander([], undefined, () => 0),
    undefined,
  )
})

const ownedOf = (...names: string[]) =>
  Object.fromEntries(names.map((name) => [cardNameKey(name), 1]))
const unused = async (): Promise<never> => {
  throw new Error('Owned commanders must not reach Scryfall here')
}

test('owned commanders come from the local index alone, complete, filtered and in name order', async () => {
  const names: string[][] = []
  const local = async (requested: string[]) => {
    names.push(requested)
    return [
      card('Zed', { released_at: '2020-01-01' }),
      card('Azure', { color_identity: ['U'] }),
      card('Beta // Back', { released_at: '2021-01-01' }),
      card('Not a leader', { type_line: 'Creature — Human' }),
      card('Preview', { released_at: '2999-01-01' }),
    ]
  }
  const owned = ownedOf('Zed', 'Azure', 'Beta', 'Not a leader', 'Preview')
  const find = async (changes: Partial<Parameters<typeof discoverCommanders>[0]>) => {
    const found = await discoverCommanders(
      { theme: '', colours: [], search: '', sort: 'popularity', owned, ...changes },
      undefined,
      { search: unused, hydrate: unused, local },
    )
    assert.equal(found.more, false)
    assert.equal(found.unranked, true)
    return found.commanders.map(({ card }) => card.name)
  }
  assert.deepEqual(await find({}), ['Azure', 'Beta // Back', 'Zed'])
  assert.deepEqual(names[0].toSorted(), Object.keys(owned).toSorted())
  assert.deepEqual(await find({ colours: ['U'] }), ['Azure'])
  assert.deepEqual(await find({ search: 'zed' }), ['Zed'])
  assert.deepEqual(await find({ sort: 'newest' }), ['Beta // Back', 'Zed', 'Azure'])
  assert.deepEqual(await find({ search: 'Nobody' }), [])
})

test('owned theme, set and index-less searches read every page and never send owned names', async () => {
  const queries: string[] = []
  const pages = [
    { data: [card('Unowned one'), card('Owned one')], has_more: true, total_cards: 4 },
    { data: [card('Unowned two'), card('Owned two')], has_more: false, total_cards: 4 },
  ]
  const providers = {
    search: async (query: string, ...rest: unknown[]) => {
      queries.push(query)
      return pages[Number(rest[3]) - 1]
    },
    hydrate: async () => [card('Owned pick'), card('Unowned pick')],
    local: async () => null,
  }
  const owned = ownedOf('Owned one', 'Owned two', 'Owned pick')
  const base = { theme: '', colours: [], search: '', owned }
  for (const filters of [base, { ...base, sets: ['tst'] }, { ...base, theme: 'Equipment' }]) {
    const found = await discoverCommanders(filters, undefined, providers)
    assert.deepEqual(
      found.commanders.map(({ card }) => card.name),
      ['Owned one', 'Owned two'],
    )
    assert.equal(found.more, false)
    assert.equal(found.next, undefined)
    assert.equal(found.total, undefined, "Scryfall's count includes unowned commanders")
  }
  const curated = await discoverCommanders({ ...base, theme: 'Tokens' }, undefined, providers)
  assert.deepEqual(
    curated.commanders.map(({ card }) => card.name),
    ['Owned pick'],
  )
  assert.deepEqual(
    curated.broader?.commanders.map(({ card }) => card.name),
    ['Owned one', 'Owned two'],
  )
  assert(queries.every((query) => !/owned/i.test(query)))
})

test('owned partners are the legal owned pairs, from the index or a filtered search', async () => {
  const partner = (name: string) => card(name, { oracle_text: 'Partner' })
  const leader = partner('Leader')
  const pool = [leader, partner('Owned mate'), card('Owned loner'), partner('Unowned mate')]
  const owned = ownedOf('Leader', 'Owned mate', 'Owned loner')
  const indexed = await discoverPartners(leader, undefined, unused, owned, async () => pool)
  const searched = await discoverPartners(
    leader,
    undefined,
    async () => pool,
    owned,
    async () => null,
  )
  for (const found of [indexed, searched])
    assert.deepEqual(
      found.commanders.map(({ card }) => card.name),
      ['Owned mate'],
    )
  const every = await discoverPartners(leader, undefined, async () => pool)
  assert.equal(every.commanders.length, 2, 'without the limit every legal partner is offered')
})
