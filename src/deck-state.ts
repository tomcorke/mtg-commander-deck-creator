import { z } from 'zod'

import { appStorage } from './app-storage.ts'
import { commanderLabel } from './domain/commander-catalog.ts'
import { ignoreReasons } from './domain/recommendation-tuning.ts'
import { defaultThemeTarget } from './deck-analysis.ts'
import { normalizeRecommendationStyle } from './domain/recommendation-types.ts'

export const deckStateKey = 'commander-deck-state'
export const savedDecksKey = 'commander-saved-decks'
export const deckStateVersion = 1

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

const finishSchema = z.enum(['nonfoil', 'foil', 'etched'])
const printingSchema = z.object({
  image: z.string(),
  backImage: z.string().optional(),
  art: z.string().optional(),
  set: z.string(),
  setName: z.string().optional(),
  collectorNumber: z.string(),
  scryfallUri: z.string().optional(),
  price: z.string().optional(),
  priceUri: z.string().optional(),
  finish: finishSchema.optional(),
  foilType: z.string().optional(),
})
const cardBase = {
  name: z.string(),
  // Card text is not stored; loading refreshes it from Scryfall (pendingDeckData).
  layout: z.string().default('normal'),
  typeLine: z.string().default(''),
  colorIdentity: z.array(z.string()).optional(),
  oracleId: z.string().optional(),
  commanderLegality: z.string().optional(),
  brawlLegality: z.string().optional(),
  manaValueKnown: z.boolean().optional(),
  gameChanger: z.boolean().optional(),
  dataStatus: z.enum(['pending', 'unavailable']).optional(),
  dataWarnings: z.array(z.string()).optional(),
  manaCost: z.string().default(''),
  manaValue: z.number(),
  power: z.string().optional(),
  toughness: z.string().optional(),
  detail: z.string().default(''),
  producedMana: z.array(z.string()).default([]),
  faces: z
    .array(z.object({ typeLine: z.string(), manaCost: z.string(), detail: z.string().optional() }))
    .default([]),
  image: z.string(),
  backImage: z.string().optional(),
  set: z.string(),
  setName: z.string().optional(),
  collectorNumber: z.string(),
  scryfallUri: z.string().optional(),
  printsUri: z.string().optional(),
  price: z.string().optional(),
  priceUri: z.string().optional(),
  tags: z.array(z.string()).default([]),
  source: z.enum(['edhrec', 'scryfall']).optional(),
  localIndexSnapshot: z.boolean().optional(),
  seedEvidence: z
    .array(
      z.object({
        name: z.string(),
        seed: z.string(),
        page: z.enum(['cards', 'commanders']),
        theme: z.string(),
        tag: z.string(),
        lift: z.number().optional(),
        decks: z.number().optional(),
      }),
    )
    .optional(),
  collectionMatch: z.boolean().optional(),
  inclusion: z.number().optional(),
  synergy: z.number().optional(),
  printings: z.array(printingSchema).optional(),
  printing: z.number().int().nonnegative().optional(),
  printingManuallySelected: z.boolean().optional(),
  finish: finishSchema.optional(),
  foilType: z.string().optional(),
}
const cardSchema = z.object({
  ...cardBase,
  reason: z.string(),
  printsUri: z.string(),
  undecidedSkips: z.number().int().positive().optional(),
})
const deckCardSchema = z.object(cardBase)
const decisionSchema = z.enum(['add', 'later', 'ignore'])

export const persistedDeckStateSchema = z.object({
  deckFormat: z.enum(['commander', 'brawl']).optional(),
  savedDeckId: z.string().default(''),
  commander: z.string().min(1),
  firstBatchPending: z.boolean().optional(),
  // A reload on the play-style step returns to it; loading a saved deck or draft clears it.
  playStylePending: z.boolean().optional(),
  commanderDetails: z.object({
    images: z.array(z.string()),
    art: z.array(z.string()),
    colours: z.array(z.string()),
    printings: z.array(z.array(printingSchema)),
    selections: z.array(z.number().int().nonnegative()),
  }),
  theme: z.string(),
  recommendationStyle: z.preprocess(
    normalizeRecommendationStyle,
    z.enum(['thematic', 'fun', 'balanced', 'competitive']).default('balanced'),
  ),
  collectionSets: z.array(z.string()).default([]),
  collectionGroups: z.array(z.string()).default([]),
  collectionMode: z.enum(['none', 'prefer', 'only']).default('none'),
  prioritizeDeckHealth: z.boolean().default(true),
  queue: z.array(cardSchema),
  localCandidateBuffer: z.array(cardSchema).optional(),
  limitedRecommendations: z.boolean(),
  decisions: z.record(z.string(), decisionSchema),
  ignoreReasons: z.record(z.string(), z.enum(ignoreReasons)).optional(),
  maxPrice: z.number().nonnegative().nullable().optional(),
  deckBudget: z.number().nonnegative().nullable().optional(),
  ignoredCards: z.array(z.string()),
  liked: z.array(z.string()),
  activeSubThemes: z.array(z.string()),
  dismissedSubThemes: z.array(z.string()),
  preferenceScores: z.record(z.string(), z.number()),
  commanderSubThemes: z.array(z.string()),
  deferredCards: z.array(
    z.object({
      card: cardSchema,
      eligibleBatch: z.number().int().positive(),
      available: z.boolean().optional(),
      later: z.boolean().optional(),
    }),
  ),
  // Ignored cards' data, so Later & ignored can show and restore them. Older saves have names only.
  ignoredDetails: z.array(cardSchema).optional(),
  batchNumber: z.number().int().positive(),
  deck: z.array(deckCardSchema).min(1).max(100),
  sideboard: z.array(deckCardSchema).default([]),
  preferredPrintSet: z.string(),
  deckTargets: z.object({
    lands: z.number().nonnegative(),
    ramp: z.number().nonnegative(),
    draw: z.number().nonnegative(),
    removal: z.number().nonnegative(),
    wipes: z.number().nonnegative(),
  }),
  // Older saves have none; restore uses the default (#501).
  themeTarget: z.number().nonnegative().optional(),
  // Expected opponents (#503). Older saves have none; unknown names are dropped on restore.
  opposingStrategies: z.array(z.string()).optional(),
  // Edited answer targets (#565). Older saves have none; restore keeps known strategies only.
  opposingAnswerTargets: z.record(z.string(), z.number()).optional(),
})

// Full-object card lists and compact field tables are both valid on disk.
const cardTable = z
  .object({ fields: z.array(z.string()), rows: z.array(z.array(z.unknown())) })
  .refine(({ fields, rows }) => rows.every((row) => row.length === fields.length))
  .transform(({ fields, rows }) =>
    rows.map((row) =>
      Object.fromEntries(
        fields.flatMap((field, index) => (row[index] === null ? [] : [[field, row[index]]])),
      ),
    ),
  )
const { deck, sideboard, queue } = persistedDeckStateSchema.shape
export const storedDeckStateSchema = persistedDeckStateSchema.extend({
  queue: z.union([queue, cardTable.pipe(queue)]),
  deck: z.union([deck, cardTable.pipe(deck)]),
  sideboard: z.union([sideboard, cardTable.pipe(sideboard.unwrap())]),
})

export type PersistedDeckState = z.infer<typeof persistedDeckStateSchema>
export type SavedDeck = { id: string; name: string; updatedAt: string; state: PersistedDeckState }

export function deckStateForStorage(state: PersistedDeckState): PersistedDeckState {
  // Scryfall data is fetched again on load: keep identity, the chosen printing, and the
  // gameplay fields that loading compares to warn about changes (currentCardData).
  const compactCard = <T extends PersistedDeckState['deck'][number]>(card: T): T => {
    const {
      layout: _layout,
      typeLine: _typeLine,
      manaCost: _manaCost,
      detail: _detail,
      faces: _faces,
      power: _power,
      toughness: _toughness,
      producedMana: _producedMana,
      tags: _tags,
      ...kept
    } = card
    return (
      card.printings?.length
        ? {
            ...kept,
            printings: [{ ...card.printings[card.printing ?? 0], ...printingSchema.parse(card) }],
            printing: 0,
          }
        : kept
    ) as T
  }
  return {
    ...state,
    deck: state.deck.map(compactCard),
    sideboard: state.sideboard.map(compactCard),
    queue: state.queue.map(compactCard),
    deferredCards: state.deferredCards.map((entry) => ({
      ...entry,
      card: compactCard(entry.card),
    })),
    ...(state.ignoredDetails && { ignoredDetails: state.ignoredDetails.map(compactCard) }),
  }
}

// Field tables store each key once per list instead of once per card.
function cardTableOf<T extends object>(cards: T[]) {
  const fields = [
    ...new Set(
      cards.flatMap((card) =>
        Object.keys(card).filter((key) => card[key as keyof T] !== undefined),
      ),
    ),
  ] as (keyof T)[]
  return { fields, rows: cards.map((card) => fields.map((field) => card[field] ?? null)) }
}

export function encodeDeckState(value: PersistedDeckState) {
  const state = deckStateForStorage(value)
  return {
    ...state,
    deck: cardTableOf(state.deck),
    sideboard: cardTableOf(state.sideboard),
    queue: cardTableOf(state.queue),
  }
}

export function restoredRecommendationDecisions(state: PersistedDeckState | null) {
  const decisions = { ...state?.decisions }
  if (!state) return decisions
  // Earlier reloads could overwrite choices with {}; board membership can recover known additions.
  const added = new Set([...state.deck, ...state.sideboard].map(({ name }) => name))
  for (const card of state.queue)
    if (!decisions[card.name] && added.has(card.name)) decisions[card.name] = 'add'
  return decisions
}

export const deckPageTitle = (cardCount: number, name: string, modified = false) =>
  `${modified ? '*' : ''}${cardCount}/100 ${name} - Commander Deck Creator`

/** Stable JSON for edit detection: loading an unchanged deck must compare equal to its save. */
export function comparableDeckState(state: PersistedDeckState) {
  // Sort keys: in-memory cards and schema-parsed saves order the same fields differently.
  // Every load re-checks card data (`dataStatus`), so that check is not a player edit.
  const sortKeys = (key: string, value: unknown) =>
    key === 'dataStatus'
      ? undefined
      : value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
        : value
  // Older saves omit fields that loading fills with these defaults.
  const withDefaults: PersistedDeckState = {
    ...state,
    localCandidateBuffer: state.localCandidateBuffer ?? [],
    ignoreReasons: state.ignoreReasons ?? {},
    maxPrice: state.maxPrice ?? null,
    deckBudget: state.deckBudget ?? null,
    ignoredDetails: state.ignoredDetails ?? [],
    themeTarget: state.themeTarget ?? defaultThemeTarget,
    opposingStrategies: state.opposingStrategies ?? [],
    opposingAnswerTargets: state.opposingAnswerTargets ?? {},
  }
  return JSON.stringify(deckStateForStorage(withDefaults), sortKeys)
}

export function deckStateChanged(saved: PersistedDeckState, current: PersistedDeckState) {
  const comparable = (state: PersistedDeckState) =>
    comparableDeckState({ ...state, savedDeckId: '' })
  return comparable(saved) !== comparable(current)
}

export const suggestedDeckName = (commander: string, theme: string, subThemes: string[]) =>
  [commanderLabel(commander), theme, ...subThemes]
    .filter((name, index, names) => name && names.indexOf(name) === index)
    .join(' - ')
export const duplicateDeckName = (decks: SavedDeck[], name: string, currentId = '') =>
  decks.some(
    (deck) =>
      deck.id !== currentId && deck.name.toLocaleLowerCase() === name.trim().toLocaleLowerCase(),
  )

export function deckDelta(saved: PersistedDeckState['deck'], current: PersistedDeckState['deck']) {
  const counts = (cards: PersistedDeckState['deck']) =>
    cards.reduce<Record<string, number>>(
      (result, card) => ({ ...result, [card.name]: (result[card.name] ?? 0) + 1 }),
      {},
    )
  const before = counts(saved)
  const after = counts(current)
  const names = new Set([...Object.keys(before), ...Object.keys(after)])
  return [...names].reduce(
    (delta, name) => ({
      added: delta.added + Math.max(0, (after[name] ?? 0) - (before[name] ?? 0)),
      removed: delta.removed + Math.max(0, (before[name] ?? 0) - (after[name] ?? 0)),
    }),
    { added: 0, removed: 0 },
  )
}

const savedDeckSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  updatedAt: z.string(),
  state: storedDeckStateSchema,
})
const serializeSavedDecks = (decks: SavedDeck[]) =>
  JSON.stringify({
    version: deckStateVersion,
    decks: decks.map((saved) => ({ ...saved, state: encodeDeckState(saved.state) })),
  })

export function loadDeckState(storage: StorageLike = appStorage()): PersistedDeckState | null {
  try {
    const parsed = z
      .object({ version: z.literal(deckStateVersion), state: storedDeckStateSchema })
      .safeParse(JSON.parse(storage.getItem(deckStateKey) ?? 'null'))
    return parsed.success ? parsed.data.state : null
  } catch {
    return null
  }
}

export function saveDeckState(state: PersistedDeckState, storage: StorageLike = appStorage()) {
  try {
    storage.setItem(
      deckStateKey,
      JSON.stringify({
        version: deckStateVersion,
        state: encodeDeckState(persistedDeckStateSchema.parse(state)),
      }),
    )
  } catch {
    // Keep deck building usable when state or storage is invalid or unavailable.
  }
}

export function clearDeckState(storage: StorageLike = appStorage()) {
  try {
    storage.removeItem(deckStateKey)
  } catch {
    // React state still resets when storage is unavailable.
  }
}

export function loadSavedDecks(storage: StorageLike = appStorage()): SavedDeck[] {
  try {
    const parsed = z
      .object({ version: z.literal(deckStateVersion), decks: z.array(savedDeckSchema) })
      .safeParse(JSON.parse(storage.getItem(savedDecksKey) ?? 'null'))
    return parsed.success ? parsed.data.decks : []
  } catch {
    return []
  }
}

export function saveSavedDeck(deck: SavedDeck, storage: StorageLike = appStorage()): SavedDeck[] {
  const decks = loadSavedDecks(storage)
  const next = [savedDeckSchema.parse(deck), ...decks.filter(({ id }) => id !== deck.id)]
  try {
    storage.setItem(savedDecksKey, serializeSavedDecks(next))
    return next
  } catch {
    return decks
  }
}

export function deleteSavedDeck(id: string, storage: StorageLike = appStorage()): SavedDeck[] {
  const next = loadSavedDecks(storage).filter((deck) => deck.id !== id)
  try {
    storage.setItem(savedDecksKey, serializeSavedDecks(next))
    return next
  } catch {
    return loadSavedDecks(storage)
  }
}
