import { type DeckFormat } from './deck-format.ts'
import {
  planFetches,
  mergeBoundaryResults,
  settleFetch,
  fetchGeneration,
  type PlannedFetch,
  type FetchBoundary,
  type FetchResponse,
} from './builder-fetches.ts'
import {
  analyseDeck,
  addsToSideboard,
  mainDeckLimit,
  type AddZone,
  type AddZoneChoice,
  defaultDeckTargets,
  defaultThemeTarget,
  rolesForCard,
  type DeckTargets,
  type TargetKey,
} from '../deck-analysis.ts'
import {
  applyDeckDoctorSwapPlan,
  undoDeckDoctorSwap,
  type DeckDoctorSwapRecord,
} from '../deck-doctor.ts'
import {
  toDeckCard,
  toDeckCardFromRecommendation,
  type Card,
  type CommanderDetails,
  type DeckCard,
  type ScryfallCard,
  type Printing,
} from './card-model.ts'
import { commanderKey, commanderNames } from './commander-catalog.ts'
import type { OpposingAnswerTargets, OpposingStrategy } from './recommendation-types.ts'
import { gameChangersAtLimit } from './play-style.ts'
import { commandersPromotionInfo, promoteDeckCards } from './commander-promotion.ts'
import { applyBuilderHydration, applyBuilderPrinting, retryBuilderData } from './builder-data.ts'
import { beginBuilderRecommendations, resetBuilder } from './builder-lifecycle.ts'
import { builderPoolKey } from './builder-settings.ts'
import { mergeRecommendationCandidates } from './recommender.ts'
import { cardConstructionError, commanderConstructionError } from './commander-construction.ts'
import { recommendationDataError } from './deck-data-status.ts'
import { addCardSearchCards } from './card-search.ts'
import { remainingDeckBudget } from './deck-price.ts'
import { boardCounts, planStartingDeck, removeBulkAdded, type BulkAddRecord } from './bulk-add.ts'
import { buildRecommendationContext } from './recommendation-context.ts'
import { completesPair } from './brackets.ts'
import type { ComboLink } from './combo-index.ts'
import {
  commitDecisionRecord,
  decisionUndoAvailable,
  restoreCommittedBatch,
  reverseCommittedDecision,
  type DecisionUndoRecord,
} from './decision-undo.ts'
import {
  advanceRecommendationQueue,
  deferBatch,
  rankRecommendationCards,
  removeBuilderTheme,
  selectBuilderTheme,
  updatePreferenceScores,
} from './recommendation-queue.ts'
import {
  focusedRecommendations,
  normalizeMaxPrice,
  type IgnoreReason,
} from './recommendation-tuning.ts'
import {
  filterByOwnership,
  ownedQuantities,
  type OwnedCardList,
  type OwnedQuantities,
  type OwnershipMode,
} from './owned-cards.ts'
import type {
  CollectionMode,
  DeferredCard,
  PowerTarget,
  RecommendationStyle,
} from './recommendation-types.ts'

/** Resolved build inputs and progress; storage and transport state belong to the caller. */
export type BuilderState = {
  today: string
  addZoneChoice: AddZoneChoice
  signatureDeckKey: string
  deckFormat?: DeckFormat
  commander: string
  commanderDetails: CommanderDetails | null
  deck: DeckCard[]
  sideboard: DeckCard[]
  queue: Card[]
  deferredCards: DeferredCard<Card>[]
  batchNumber: number
  decisions: Record<string, 'add' | 'later' | 'ignore'>
  ignoreReasons: Record<string, IgnoreReason>
  ignoredCards: string[]
  /** Card data for ignored names, so Later & ignored can show and restore them. */
  ignoredDetails: Card[]
  liked: string[]
  preferenceScores: Record<string, number>
  deckTargets: DeckTargets
  /** Main-deck cards the player wants matching the theme; display only, never scored. */
  themeTarget: number
  /** Expected opponents (#503): strategies whose answers recommendations favour. */
  opposingStrategies: OpposingStrategy[]
  /** Edited answer targets per strategy (#565); missing ones use the default. */
  opposingAnswerTargets: OpposingAnswerTargets
  theme: string
  activeSubThemes: string[]
  dismissedSubThemes: string[]
  commanderSubThemes: string[]
  recommendationStyle: RecommendationStyle
  powerTarget: PowerTarget
  maxPrice: number | null
  deckBudget: number | null
  ownershipMode: OwnershipMode
  /** The player's owned cards. App-wide rather than deck data: never saved with a deck. */
  ownedCards: OwnedQuantities
  /** Changes whenever the owned list does, so Owned only rebuilds its pool. */
  ownedRevision: string
  focusedRole: TargetKey | null
  includeCreature: boolean
  excludeGameChangers: boolean
  limitGameChangers: boolean
  excludeTutors: boolean
  excludeExtraTurns: boolean
  excludeUnreleased: boolean
  collectionMode: CollectionMode
  collectionSets: string[]
  collectionGroups: string[]
  preferredPrintSet: string
  recommendationOptionsChanged: boolean
  committedPoolKey: string
  deckDoctorHistory: DeckDoctorSwapRecord[]
  /** The last "Add all" or starting deck, undoable in one step. Session-only. */
  bulkAdd: BulkAddRecord | null
  /** The last Add, Later or Ignore, undoable in one step. Session-only. */
  lastDecision: DecisionUndoRecord | null
  /** Per-build logical quota; transport caches and wall clocks never replenish it. */
  signatureQuota: { pages: number; cards: number }
  fetchEpoch: number
  hydrationBoundary: number
  fetchSequence: number
  fetchBoundary: FetchBoundary | null
  pendingFetches: BuilderFetchWork[]
  completedFetches: BuilderFetchWork[]
  localCandidateBuffer: Card[]
  /**
   * Commander theme favourites the price cap left out of the last pool (#632). Session-only:
   * the queue never holds them, so only a pool load can say which they are.
   */
  priceCappedFavourites: Card[]
  /**
   * Known combos among the deck and pool, set by the app when combo data loads or the pool
   * changes. Never re-ranks on its own; High-Power and Unlimited score the next ranking with it (#502).
   */
  comboLinks: ComboLink[]
}

export function createBuilderState(today: string, signatureDeckKey: string): BuilderState {
  const state: BuilderState = {
    today,
    addZoneChoice: null,
    signatureDeckKey,
    commander: '',
    commanderDetails: null,
    deck: [],
    sideboard: [],
    queue: [],
    deferredCards: [],
    batchNumber: 1,
    decisions: {},
    ignoreReasons: {},
    ignoredCards: [],
    ignoredDetails: [],
    liked: [],
    preferenceScores: {},
    deckTargets: { ...defaultDeckTargets },
    themeTarget: defaultThemeTarget,
    opposingStrategies: [],
    opposingAnswerTargets: {},
    theme: '',
    activeSubThemes: [],
    dismissedSubThemes: [],
    commanderSubThemes: [],
    recommendationStyle: 'balanced',
    powerTarget: 'precon',
    maxPrice: null,
    deckBudget: null,
    ownershipMode: 'ignore',
    ownedCards: {},
    ownedRevision: '',
    focusedRole: null,
    includeCreature: true,
    excludeGameChangers: true,
    limitGameChangers: false,
    excludeTutors: true,
    excludeExtraTurns: true,
    excludeUnreleased: true,
    collectionMode: 'none',
    collectionSets: [],
    collectionGroups: [],
    preferredPrintSet: '',
    recommendationOptionsChanged: false,
    committedPoolKey: '',
    deckDoctorHistory: [],
    bulkAdd: null,
    lastDecision: null,
    pendingFetches: [],
    completedFetches: [],
    localCandidateBuffer: [],
    priceCappedFavourites: [],
    comboLinks: [],
    signatureQuota: { pages: 0, cards: 0 },
    fetchEpoch: 0,
    hydrationBoundary: 0,
    fetchSequence: 0,
    fetchBoundary: null,
  }
  state.committedPoolKey = builderPoolKey(state)
  return state
}

export type BuilderSettings = Pick<
  BuilderState,
  | 'recommendationStyle'
  | 'powerTarget'
  | 'maxPrice'
  | 'deckBudget'
  | 'ownershipMode'
  | 'includeCreature'
  | 'excludeGameChangers'
  | 'limitGameChangers'
  | 'excludeTutors'
  | 'excludeExtraTurns'
  | 'excludeUnreleased'
  | 'deckTargets'
  | 'opposingStrategies'
  | 'opposingAnswerTargets'
>

export type BuilderProgress = Pick<
  BuilderState,
  'deferredCards' | 'batchNumber' | 'preferenceScores'
>

export type BuilderAction =
  | { type: 'settleFetch'; id: string; response: FetchResponse }
  | { type: 'startOver'; today: string; signatureDeckKey: string }
  | {
      type: 'beginRecommendations'
      deckFormat?: DeckFormat
      commander: string
      preserveDeck: boolean
      progress?: BuilderProgress
      extraCreatureTypes: string[]
      today: string
      signatureDeckKey: string
    }
  | { type: 'restore'; state: BuilderState }
  | { type: 'data'; changes: Partial<BuilderState> }
  | { type: 'hydrate'; results: [string, ScryfallCard][] }
  | { type: 'retryData' }
  | {
      type: 'printing'
      board: 'queue' | 'deck' | 'sideboard'
      index: number
      name: string
      printings: Printing[]
      selection: number
      automatic: boolean
    }
  | { type: 'chooseZone'; zone: AddZone }
  | { type: 'decide'; card: Card; decision: 'add' | 'later' | 'ignore' }
  | { type: 'ignoreReason'; name: string; reason: IgnoreReason | null }
  | { type: 'like'; name: string }
  | { type: 'theme'; theme: string }
  /** A builder theme choice: the theme when none is declared, otherwise an extra theme. */
  | { type: 'selectSubTheme'; name: string }
  /** Removes the theme or an extra theme; the first extra theme replaces a removed theme. */
  | { type: 'removeSubTheme'; name: string }
  | { type: 'dismissSubTheme'; name: string; evidenceCount: number }
  | { type: 'settings'; settings: Partial<BuilderSettings> }
  | { type: 'targets'; targets: Partial<DeckTargets> }
  | { type: 'discoverDoctor' }
  | {
      type: 'promote'
      candidate: DeckCard
      /** The second commander of a partner pair. */
      partner?: DeckCard
      outgoingNames: string[]
      keepOutgoing: boolean
      details: CommanderDetails | null
    }
  | { type: 'focus'; role: TargetKey | null }
  | { type: 'completeFocus' }
  | { type: 'collectionMode'; mode: CollectionMode }
  | { type: 'ownedCards'; list: OwnedCardList | null }
  | { type: 'toggleSet'; code: string }
  | { type: 'commitSettings' }
  | { type: 'nextBatch'; extraSubTheme?: string }
  | {
      type: 'poolLoaded'
      queue: Card[]
      deferredCards: DeferredCard<Card>[]
      poolKey: string
      priceCappedFavourites?: Card[]
    }
  | { type: 'addGuidance'; card: Card }
  | { type: 'addCollection'; card: ScryfallCard }
  | { type: 'addSearch'; cards: ScryfallCard[] }
  /** Choose lands: the planned nonbasics the player kept (#589), then basics for the rest. */
  | { type: 'addBasics'; cards: { card: DeckCard; count: number }[]; nonbasics?: Card[] }
  | { type: 'addOneBasic'; card: DeckCard }
  | { type: 'removeCard'; board: 'deck' | 'sideboard'; index: number }
  | { type: 'moveCard'; board: 'deck' | 'sideboard'; index: number }
  | { type: 'commanders'; cards: DeckCard[]; details: CommanderDetails; signatureDeckKey: string }
  | {
      type: 'doctorApply'
      id: string
      cuts: { cutIndex: number; cutCard: DeckCard }[]
      additions: Card[]
      moveCutToSideboard: boolean
    }
  | { type: 'doctorUndo'; id: string; refreshedCut?: DeckCard }
  | { type: 'addBatch' }
  | { type: 'buildStartingDeck'; basics: DeckCard[] }
  | { type: 'undoBulkAdd' }
  | { type: 'undoDecision' }
  /** Act on a Later or ignored card from an earlier batch: add it, move it to Later, or requeue it. */
  | { type: 'setAside'; name: string; to: 'add' | 'later' | 'return' }

/** Phase 3 adds reservations, quotas and settlement to these boundary descriptions. */
export type BuilderFetchRequest =
  | { kind: 'pool'; boundary: 'commitSettings' | 'initialisation' }
  | { kind: 'doctor-candidates'; boundary: 'deckEdit' }
  | PlannedFetch
export type BuilderFetchWork = PlannedFetch
export type BuilderActionResult = {
  state: BuilderState
  fetchRequests: BuilderFetchRequest[]
  error?: string
  /** A status line for a completed action, such as a bulk add that skipped some cards. */
  notice?: string
}

const excludesGameChangers = (state: BuilderState) =>
  state.excludeGameChangers || (state.limitGameChangers && gameChangersAtLimit(state.deck))

const context = (state: BuilderState, candidates: Card[]) =>
  buildRecommendationContext(
    {
      ...state,
      commanderDetails: state.commanderDetails ?? undefined,
      prioritizeDeckHealth: state.recommendationStyle !== 'thematic',
    },
    candidates,
  )

function commitFeedback(state: BuilderState): BuilderState {
  const batch = focusedRecommendations(state.queue, state.focusedRole, rolesForCard).slice(0, 4)
  return {
    ...state,
    preferenceScores: updatePreferenceScores(
      batch,
      state.decisions,
      state.liked,
      state.preferenceScores,
      state.ignoreReasons,
      [state.theme, ...state.activeSubThemes],
    ),
    deferredCards: [
      ...state.deferredCards,
      ...deferBatch(
        batch.filter((card) => state.decisions[card.name] === 'later'),
        state.decisions,
        state.batchNumber,
        (card) => card.name,
      ),
    ],
    decisions: {},
    ignoreReasons: {},
    liked: state.liked.filter((name) => !batch.some((card) => card.name === name)),
  }
}

function commitSettings(state: BuilderState): BuilderActionResult {
  const poolChanged = state.committedPoolKey !== builderPoolKey(state)
  const committed = commitFeedback(state)
  if (poolChanged)
    return { state: committed, fetchRequests: [{ kind: 'pool', boundary: 'commitSettings' }] }
  const excluded = new Set([
    ...committed.ignoredCards,
    ...[...committed.deck, ...committed.sideboard].map((card) => card.name),
    ...committed.deferredCards.map(({ card }) => card.name),
  ])
  const candidates = committed.queue.filter((card) => !excluded.has(card.name))
  return {
    state: {
      ...committed,
      recommendationOptionsChanged: false,
      queue: rankRecommendationCards(
        candidates,
        context(committed, candidates),
        committed.includeCreature,
        rolesForCard,
      ),
    },
    fetchRequests: [],
  }
}

/** Any decision but a new Ignore lifts the card's ignore; the data travels with the name. */
function ignoredLists(state: BuilderState, card: Card, ignoring: boolean) {
  const ignoredDetails = state.ignoredDetails.filter(({ name }) => name !== card.name)
  return ignoring
    ? {
        ignoredCards: [...new Set([...state.ignoredCards, card.name])],
        ignoredDetails: [...ignoredDetails, card],
      }
    : { ignoredCards: state.ignoredCards.filter((name) => name !== card.name), ignoredDetails }
}

function decision(
  state: BuilderState,
  action: Extract<BuilderAction, { type: 'decide' }>,
): BuilderActionResult {
  const { card } = action
  const previous = state.decisions[card.name]
  const sideboarding = addsToSideboard(state)
  const board = sideboarding ? 'sideboard' : 'deck'
  const ignoring = action.decision === 'ignore' && previous !== action.decision
  if (previous !== 'add' && action.decision === 'add') {
    const error = recommendationDataError(
      card,
      state[board],
      state.commanderDetails?.colours ?? [],
      excludesGameChangers(state),
      state.powerTarget,
      state.deck,
      state.comboLinks,
      state.deckFormat,
    )
    if (error) return { state, fetchRequests: [], error: `${card.name}: ${error}` }
  }
  const decisions = { ...state.decisions }
  const ignoreReasons = { ...state.ignoreReasons }
  delete ignoreReasons[card.name]
  if (previous === action.decision) delete decisions[card.name]
  else decisions[card.name] = action.decision
  let deck = state.deck
  let sideboard = state.sideboard
  if (previous === 'add') {
    deck = deck.filter((item) => item.name !== card.name)
    sideboard = sideboard.filter((item) => item.name !== card.name)
  } else if (action.decision === 'add') {
    const added = toDeckCardFromRecommendation(card)
    if (sideboarding) sideboard = [...sideboard, added]
    else deck = [...deck, added]
  }
  return {
    state: {
      ...state,
      deck,
      sideboard,
      decisions,
      ignoreReasons,
      ...ignoredLists(state, card, ignoring),
      liked: ignoring ? state.liked.filter((name) => name !== card.name) : state.liked,
    },
    fetchRequests: [],
  }
}

const done = (state: BuilderState): BuilderActionResult => ({ state, fetchRequests: [] })
const invalid = (state: BuilderState, error: string): BuilderActionResult => ({
  ...done(state),
  error,
})

function applyDecide(
  state: BuilderState,
  action: Extract<BuilderAction, { type: 'decide' }>,
): BuilderActionResult {
  const { name } = action.card
  const previous = state.decisions[name]
  const result = decision(state, action)
  if (result.error) return result
  // Pressing the chosen button again clears the decision, which needs no undo of its own.
  const lastDecision: DecisionUndoRecord | null =
    previous === action.decision
      ? state.lastDecision?.card.name === name
        ? null
        : state.lastDecision
      : {
          card: action.card,
          decision: action.decision,
          ...(previous && { previous }),
          liked: state.liked.includes(name),
          ...(state.ignoreReasons[name] && { reason: state.ignoreReasons[name] }),
          added: action.decision === 'add' ? { [name]: 1 } : {},
          baseline: boardCounts([name], state),
        }
  return { ...result, state: { ...result.state, lastDecision } }
}

const decisionVerbs = { add: 'Add', later: 'Later', ignore: 'Ignore' } as const

/**
 * Undo the last decision. In its own batch, the card returns to its previous decision. After Next
 * recommendations, the committed batch comes back when nothing has changed since; otherwise the
 * card is queued again and the affinity its decision taught is taken back.
 */
function applyUndoDecision(state: BuilderState): BuilderActionResult {
  const record = state.lastDecision
  if (!record || !decisionUndoAvailable(record, state)) return invalid(state, 'Nothing to undo.')
  const { name } = record.card
  let base = state
  if (record.committed) {
    const restored = restoreCommittedBatch(record, state)
    if (!restored)
      return {
        ...done({
          ...reverseCommittedDecision(record, state, commanderNames(state.commander).length),
          lastDecision: null,
        }),
        notice: `Undid ${decisionVerbs[record.decision]} for ${name}. It’s back in the recommendations.`,
      }
    base = restored
  }
  const card = base.queue.find((item) => item.name === name) ?? record.card
  const result = decision(base, {
    type: 'decide',
    card,
    decision: record.previous ?? record.decision,
  })
  if (result.error) return invalid(state, result.error)
  const next = result.state
  return {
    ...done({
      ...next,
      liked: record.liked && !next.liked.includes(name) ? [...next.liked, name] : next.liked,
      ignoreReasons:
        record.previous === 'ignore' && record.reason
          ? { ...next.ignoreReasons, [name]: record.reason }
          : next.ignoreReasons,
      lastDecision: null,
    }),
    notice: `Undid ${decisionVerbs[record.decision]} for ${name}.${
      record.committed ? ' Your previous batch is back.' : ''
    }`,
  }
}

/** Add a set-aside card with the same checks as the batch's Add button. */
function addSetAside(state: BuilderState, lifted: BuilderState, card: Card): BuilderActionResult {
  const board = addsToSideboard(state) ? 'sideboard' : 'deck'
  const error = recommendationDataError(
    card,
    state[board],
    state.commanderDetails?.colours ?? [],
    excludesGameChangers(state),
    state.powerTarget,
    state.deck,
    state.comboLinks,
    state.deckFormat,
  )
  if (error) return invalid(state, `${card.name}: ${error}`)
  return {
    ...done({
      ...lifted,
      [board]: [...state[board], toDeckCardFromRecommendation(card)],
      queue: state.queue.filter((item) => item.name !== card.name),
    }),
    notice: `Added ${card.name} to the ${board === 'deck' ? 'deck' : 'sideboard'}.`,
  }
}

/** Add, re-defer or requeue a card set aside in an earlier batch. Learned affinity is unchanged. */
function applySetAside(
  state: BuilderState,
  action: Extract<BuilderAction, { type: 'setAside' }>,
): BuilderActionResult {
  const { name } = action
  const waiting = state.deferredCards.find(({ card }) => card.name === name)
  const card = state.ignoredDetails.find((item) => item.name === name) ?? waiting?.card
  if (state.decisions[name]) return invalid(state, `${name} is in this batch; decide on it there.`)
  if (!state.ignoredCards.includes(name) && !waiting)
    return invalid(state, `${name} is no longer set aside.`)
  const lifted: BuilderState = {
    ...state,
    ignoredCards: state.ignoredCards.filter((item) => item !== name),
    ignoredDetails: state.ignoredDetails.filter((item) => item.name !== name),
    deferredCards: state.deferredCards.filter((entry) => entry !== waiting),
    lastDecision: state.lastDecision?.card.name === name ? null : state.lastDecision,
  }
  if (!card)
    return action.to === 'return'
      ? { ...done(lifted), notice: `${name} is no longer ignored.` }
      : invalid(state, `${name}: card data is unavailable. Un-ignore it instead.`)
  if (action.to === 'add') return addSetAside(state, lifted, card)
  if (action.to === 'later')
    return {
      ...done({
        ...lifted,
        deferredCards: [
          ...lifted.deferredCards,
          { card, eligibleBatch: state.batchNumber + 4, later: true },
        ],
      }),
      notice: `${name} moved to Later. It may return in a later batch.`,
    }
  return {
    ...done({
      ...lifted,
      queue: state.queue.some((item) => item.name === name) ? state.queue : [...state.queue, card],
    }),
    notice: `${name} is back in the recommendations.`,
  }
}

function applyIgnoreReason(
  state: BuilderState,
  action: Extract<BuilderAction, { type: 'ignoreReason' }>,
): BuilderActionResult {
  const ignoreReasons = { ...state.ignoreReasons }
  if (action.reason === null) delete ignoreReasons[action.name]
  else ignoreReasons[action.name] = action.reason
  return done({ ...state, ignoreReasons })
}

function applyLike(
  state: BuilderState,
  action: Extract<BuilderAction, { type: 'like' }>,
): BuilderActionResult {
  return done({
    ...state,
    liked: state.liked.includes(action.name)
      ? state.liked.filter((name) => name !== action.name)
      : [...state.liked, action.name],
  })
}

function applyTheme(
  state: BuilderState,
  action: Extract<BuilderAction, { type: 'theme' }>,
): BuilderActionResult {
  return done({ ...state, theme: action.theme, recommendationOptionsChanged: true })
}

function applySelectSubTheme(
  state: BuilderState,
  action: Extract<BuilderAction, { type: 'selectSubTheme' }>,
): BuilderActionResult {
  const { theme, activeSubThemes } = selectBuilderTheme(state, action.name)
  // No recommendationOptionsChanged: the changed pool key rebuilds on Next recommendations,
  // so the current batch stays on screen.
  return done({ ...state, theme, activeSubThemes })
}

function applyRemoveSubTheme(
  state: BuilderState,
  action: Extract<BuilderAction, { type: 'removeSubTheme' }>,
): BuilderActionResult {
  return done({
    ...state,
    ...removeBuilderTheme(state, action.name),
    recommendationOptionsChanged: true,
  })
}

function applyDismissSubTheme(
  state: BuilderState,
  action: Extract<BuilderAction, { type: 'dismissSubTheme' }>,
): BuilderActionResult {
  return done({
    ...state,
    dismissedSubThemes: [
      ...state.dismissedSubThemes.filter(
        (item) => item !== action.name && !item.startsWith(`${action.name}:`),
      ),
      `${action.name}:${action.evidenceCount}`,
    ],
  })
}

function applySettings(
  state: BuilderState,
  action: Extract<BuilderAction, { type: 'settings' }>,
): BuilderActionResult {
  return done({
    ...state,
    ...action.settings,
    maxPrice:
      action.settings.maxPrice === undefined
        ? state.maxPrice
        : normalizeMaxPrice(action.settings.maxPrice),
    deckBudget:
      action.settings.deckBudget === undefined
        ? state.deckBudget
        : normalizeMaxPrice(action.settings.deckBudget),
    recommendationOptionsChanged: true,
  })
}

function applyCollectionMode(
  state: BuilderState,
  action: Extract<BuilderAction, { type: 'collectionMode' }>,
): BuilderActionResult {
  return done({
    ...state,
    collectionMode: action.mode,
    collectionSets: action.mode === 'none' ? [] : state.collectionSets,
    collectionGroups: action.mode === 'none' ? [] : state.collectionGroups,
    recommendationOptionsChanged: true,
  })
}

function applyToggleSet(
  state: BuilderState,
  action: Extract<BuilderAction, { type: 'toggleSet' }>,
): BuilderActionResult {
  const collectionSets = state.collectionSets.includes(action.code)
    ? state.collectionSets.filter((code) => code !== action.code)
    : [...state.collectionSets, action.code]
  return done({
    ...state,
    collectionSets,
    collectionGroups: [],
    recommendationOptionsChanged: true,
    collectionMode: !collectionSets.length
      ? 'none'
      : state.collectionMode === 'none'
        ? 'prefer'
        : state.collectionMode,
  })
}

function applyFocus(
  state: BuilderState,
  action: Extract<BuilderAction, { type: 'focus' }>,
): BuilderActionResult {
  const result = commitSettings(state)
  return {
    ...result,
    state: {
      ...result.state,
      focusedRole: action.role === state.focusedRole ? null : action.role,
    },
  }
}

function applyCompleteFocus(
  state: BuilderState,
  _action: Extract<BuilderAction, { type: 'completeFocus' }>,
): BuilderActionResult {
  return state.focusedRole &&
    !state.recommendationOptionsChanged &&
    analyseDeck(state.deck).counts[state.focusedRole] >= state.deckTargets[state.focusedRole]
    ? applyBuilderAction(state, { type: 'focus', role: null })
    : done(state)
}

function applyCommitSettings(
  state: BuilderState,
  _action: Extract<BuilderAction, { type: 'commitSettings' }>,
): BuilderActionResult {
  return commitSettings(state)
}

function applyNextBatch(
  state: BuilderState,
  action: Extract<BuilderAction, { type: 'nextBatch' }>,
): BuilderActionResult {
  if (state.recommendationOptionsChanged || state.committedPoolKey !== builderPoolKey(state))
    return commitSettings(state)
  const batch = focusedRecommendations(state.queue, state.focusedRole, rolesForCard).slice(0, 4)
  const next = advanceRecommendationQueue({
    ...state,
    ...context(state, state.queue),
    cardRoles: rolesForCard,
    extraSubTheme: action.extraSubTheme ?? '',
  })
  return done({
    ...state,
    ...next,
    decisions: {},
    ignoreReasons: {},
    liked: state.liked.filter((name) => !batch.some((card) => card.name === name)),
  })
}

function applyAddGuidanceOrAddCollection(
  state: BuilderState,
  action: Extract<BuilderAction, { type: 'addGuidance' | 'addCollection' }>,
): BuilderActionResult {
  const identity = state.commanderDetails?.colours ?? []
  const added =
    action.type === 'addCollection'
      ? toDeckCard(action.card)
      : toDeckCardFromRecommendation(action.card)
  const board = addsToSideboard(state) ? 'sideboard' : 'deck'
  const error =
    action.type === 'addCollection'
      ? cardConstructionError(added, state[board], identity, state.deckFormat)
      : recommendationDataError(
          added,
          state[board],
          identity,
          excludesGameChangers(state),
          state.powerTarget,
          state.deck,
          state.comboLinks,
          state.deckFormat,
        )
  return error
    ? invalid(state, `${added.name}: ${error}`)
    : done({
        ...state,
        [board]: [...state[board], added],
        queue: state.queue.filter((card) => card.name !== added.name),
      })
}

function applyAddSearch(
  state: BuilderState,
  action: Extract<BuilderAction, { type: 'addSearch' }>,
): BuilderActionResult {
  const identity = state.commanderDetails?.colours ?? []
  try {
    if (!action.cards.length) return invalid(state, 'Select at least one card.')
    const result = addCardSearchCards(
      action.cards,
      state.deck,
      state.sideboard,
      identity,
      mainDeckLimit(state),
      state.deckFormat,
    )
    const names = new Set(action.cards.map((card) => card.name))
    return done({
      ...state,
      deck: result.deck,
      sideboard: result.sideboard,
      queue: state.queue.filter((card) => !names.has(card.name)),
    })
  } catch (error) {
    return invalid(
      state,
      error instanceof Error ? error.message : 'Could not add the selected cards.',
    )
  }
}

function applyAddBasics(
  state: BuilderState,
  action: Extract<BuilderAction, { type: 'addBasics' }>,
): BuilderActionResult {
  const identity = state.commanderDetails?.colours ?? []
  const deck = [...state.deck]
  // Planned nonbasics pass the same checks as a manual Add, each against the deck as it grows.
  for (const card of action.nonbasics ?? []) {
    if (completesPair(card, deck, state.powerTarget, state.comboLinks))
      return invalid(state, card.name + ' would complete a two-card combo.')
    const added = toDeckCardFromRecommendation(card)
    const error = recommendationDataError(
      added,
      deck,
      identity,
      excludesGameChangers({ ...state, deck }),
      state.powerTarget,
      undefined,
      undefined,
      state.deckFormat,
    )
    if (error) return invalid(state, `${added.name}: ${error}`)
    deck.push(added)
  }
  for (const { card, count } of action.cards) {
    if (!Number.isInteger(count) || count < 0 || count > 100)
      return invalid(state, 'Invalid basic-land count.')
    if (!/\bBasic\b/.test(card.typeLine)) return invalid(state, 'Choose a basic land.')
    const error = cardConstructionError(card, state.deck, identity, state.deckFormat)
    if (error) return invalid(state, error)
  }
  const additions = action.cards.flatMap(({ card, count }) =>
    Array.from({ length: count }, () => ({ ...card })),
  )
  const added = new Set((action.nonbasics ?? []).map(({ name }) => name))
  return done({
    ...state,
    deck: [...deck, ...additions].slice(0, 100),
    queue: added.size ? state.queue.filter(({ name }) => !added.has(name)) : state.queue,
    deferredCards: added.size
      ? state.deferredCards.filter(({ card }) => !added.has(card.name))
      : state.deferredCards,
  })
}

function applyAddOneBasic(
  state: BuilderState,
  action: Extract<BuilderAction, { type: 'addOneBasic' }>,
): BuilderActionResult {
  const identity = state.commanderDetails?.colours ?? []
  const error = cardConstructionError(action.card, state.deck, identity, state.deckFormat)
  return error ? invalid(state, error) : done({ ...state, deck: [...state.deck, action.card] })
}

function applyRemoveCard(
  state: BuilderState,
  action: Extract<BuilderAction, { type: 'removeCard' }>,
): BuilderActionResult {
  const removed = state[action.board][action.index]
  if (!removed) return done(state)
  const decisions = { ...state.decisions }
  if (decisions[removed.name] === 'add') delete decisions[removed.name]
  return done({
    ...state,
    decisions,
    [action.board]: state[action.board].filter((_, index) => index !== action.index),
  })
}

function applyMoveCard(
  state: BuilderState,
  action: Extract<BuilderAction, { type: 'moveCard' }>,
): BuilderActionResult {
  const identity = state.commanderDetails?.colours ?? []
  const card = state[action.board][action.index]
  if (!card) return done(state)
  const destination = action.board === 'deck' ? 'sideboard' : 'deck'
  if (destination === 'deck') {
    const error = cardConstructionError(card, state.deck, identity, state.deckFormat)
    if (error) return invalid(state, `${card.name}: ${error}`)
  }
  return done({
    ...state,
    [destination]: [...state[destination], card],
    [action.board]: state[action.board].filter((_, index) => index !== action.index),
  })
}

function applyCommanders(
  state: BuilderState,
  action: Extract<BuilderAction, { type: 'commanders' }>,
): BuilderActionResult {
  const error = commanderConstructionError(action.cards, state.deckFormat)
  if (error) return invalid(state, error)
  return done({
    ...state,
    commander: commanderKey(action.cards.map((card) => card.name)),
    commanderDetails: {
      ...action.details,
      colours: [...new Set(action.cards.flatMap((card) => card.colorIdentity ?? []))],
    },
    signatureDeckKey: action.signatureDeckKey,
    deck: action.cards,
  })
}

function applyDoctorApply(
  state: BuilderState,
  action: Extract<BuilderAction, { type: 'doctorApply' }>,
): BuilderActionResult {
  const identity = state.commanderDetails?.colours ?? []
  try {
    const result = applyDeckDoctorSwapPlan({
      ...action,
      deck: state.deck,
      sideboard: state.sideboard,
      commanderCount: commanderNames(state.commander).length,
      commanderColours: identity,
      deckFormat: state.deckFormat,
    })
    const planned = result.deck.filter(
      (card) => !action.additions.some((add) => add.name === card.name),
    )
    for (const card of action.additions) {
      if (completesPair(card, planned, state.powerTarget, state.comboLinks))
        return invalid(state, card.name + ' would complete a two-card combo.')
      const error = recommendationDataError(
        card,
        [],
        identity,
        excludesGameChangers({ ...state, deck: planned }),
        state.powerTarget,
        planned,
        undefined,
        state.deckFormat,
      )
      if (error) return invalid(state, error)
      planned.push(card)
    }
    return done({
      ...state,
      deck: result.deck,
      sideboard: result.sideboard,
      deckDoctorHistory: [...state.deckDoctorHistory, ...result.records],
    })
  } catch (error) {
    return invalid(state, error instanceof Error ? error.message : 'Could not apply the changes.')
  }
}

function applyDoctorUndo(
  state: BuilderState,
  action: Extract<BuilderAction, { type: 'doctorUndo' }>,
): BuilderActionResult {
  const identity = state.commanderDetails?.colours ?? []
  const record = state.deckDoctorHistory.find((swap) => swap.id === action.id)
  if (!record) return invalid(state, 'Swap not found.')
  if (record.cutCard && !action.refreshedCut)
    return invalid(state, 'Refresh the cut card before undoing this swap.')
  try {
    const result = undoDeckDoctorSwap({
      deck: state.deck,
      sideboard: state.sideboard,
      commanderCount: commanderNames(state.commander).length,
      commanderColours: identity,
      deckFormat: state.deckFormat,
      record: { ...record, cutCard: action.refreshedCut },
    })
    return done({
      ...state,
      deck: result.deck,
      sideboard: result.sideboard,
      deckDoctorHistory: state.deckDoctorHistory.filter((swap) => swap.id !== action.id),
    })
  } catch (error) {
    return invalid(state, error instanceof Error ? error.message : 'Could not undo swap safely.')
  }
}

function applyPromotion(
  state: BuilderState,
  action: Extract<BuilderAction, { type: 'promote' }>,
): BuilderActionResult {
  const deck = action.keepOutgoing
    ? state.deck
    : state.deck.filter((card) => !action.outgoingNames.includes(card.name))
  const candidates = [action.candidate, ...(action.partner ? [action.partner] : [])]
  const promotion = commandersPromotionInfo(
    candidates,
    deck,
    action.keepOutgoing ? (state.commanderDetails?.colours ?? []) : [],
  )
  if (!promotion.canPromote)
    return invalid(state, promotion.error ?? 'This card cannot lead the current deck.')
  const error = commanderConstructionError(candidates, state.deckFormat)
  if (error) return invalid(state, error)
  const names = candidates.map(({ name }) => name)
  const commander = commanderKey(names)
  const next = promoteDeckCards(deck, state.sideboard, candidates)
  return done({
    ...state,
    ...next,
    commander,
    commanderDetails: action.details,
    queue: state.queue.filter((card) => !names.includes(card.name)),
  })
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

function applyAddBatch(state: BuilderState): BuilderActionResult {
  const batch = focusedRecommendations(state.queue, state.focusedRole, rolesForCard).slice(0, 4)
  let next = state
  const added: string[] = []
  const skipped: string[] = []
  for (const card of batch) {
    if (next.decisions[card.name]) continue
    if (completesPair(card, next.deck, next.powerTarget, next.comboLinks)) {
      skipped.push(card.name + ' would complete a two-card combo. Review it individually.')
      continue
    }
    const result = decision(next, { type: 'decide', card, decision: 'add' })
    if (result.error) skipped.push(result.error)
    else {
      next = result.state
      added.push(card.name)
    }
  }
  if (!added.length)
    return invalid(state, skipped[0] ?? 'Every card in this batch already has a decision.')
  const record: BulkAddRecord = {
    kind: 'batch',
    added: Object.fromEntries(added.map((name) => [name, 1])),
    baseline: boardCounts(added, state),
    extraBasics: 0,
    before: { queue: state.queue, deferredCards: state.deferredCards },
    after: { queue: next.queue, deferredCards: next.deferredCards },
  }
  return {
    ...done({ ...next, bulkAdd: record, lastDecision: null }),
    notice: `Added ${plural(added.length, 'card')} from this batch.${skipped.length ? ` Skipped ${skipped.join(' ')}` : ''}`,
  }
}

function applyBuildStartingDeck(
  state: BuilderState,
  action: Extract<BuilderAction, { type: 'buildStartingDeck' }>,
): BuilderActionResult {
  if (!state.commanderDetails) return invalid(state, 'Choose a commander first.')
  if (state.deck.length >= 100) return invalid(state, 'The main deck already has 100 cards.')
  if (state.recommendationOptionsChanged || state.committedPoolKey !== builderPoolKey(state))
    return invalid(state, 'Show the next recommendations to apply your new settings first.')
  let plan
  try {
    plan = planStartingDeck(state, action.basics)
  } catch (error) {
    return invalid(state, error instanceof Error ? error.message : 'Could not build a draft.')
  }
  const deck = [...state.deck, ...plan.additions]
  // A final full check, so a planning slip can never leave an illegal deck.
  const identity = state.commanderDetails.colours
  for (let index = state.deck.length; index < deck.length; index += 1) {
    const error = cardConstructionError(
      deck[index],
      deck.slice(0, index),
      identity,
      state.deckFormat,
    )
    if (error) return invalid(state, `${deck[index].name}: ${error}`)
  }
  if (deck.length !== 100) return invalid(state, 'Could not fill the deck to 100 cards.')
  const budgetLeft = remainingDeckBudget(state.deckBudget, deck)
  if (budgetLeft !== null && budgetLeft < 0)
    return invalid(
      state,
      'Your deck budget can’t cover a full 100-card deck. Raise it in Recommendation settings.',
    )
  const addedCopies: Record<string, number> = {}
  for (const { name } of plan.additions) addedCopies[name] = (addedCopies[name] ?? 0) + 1
  const queue = state.queue.filter((card) => !plan.taken.has(card.name))
  const deferredCards = state.deferredCards.filter(({ card }) => !plan.taken.has(card.name))
  const record: BulkAddRecord = {
    kind: 'draft',
    added: addedCopies,
    baseline: boardCounts(Object.keys(addedCopies), state),
    extraBasics: plan.extraBasics,
    before: { queue: state.queue, deferredCards: state.deferredCards },
    after: { queue, deferredCards },
  }
  return {
    ...done({ ...state, deck, queue, deferredCards, bulkAdd: record, lastDecision: null }),
    notice: `Starting deck built: added ${plural(plan.additions.length, 'card')}.${plan.extraBasics ? ` Ran short of suggestions, so ${plural(plan.extraBasics, 'extra basic land')} filled the gap.` : ''}`,
  }
}

function applyUndoBulkAdd(state: BuilderState): BuilderActionResult {
  const record = state.bulkAdd
  if (!record) return invalid(state, 'Nothing to undo.')
  const boards = removeBulkAdded(record, state, commanderNames(state.commander).length)
  const names = new Set(Object.keys(record.added))
  const decisions = { ...state.decisions }
  for (const name of names) if (decisions[name] === 'add') delete decisions[name]
  const held = new Set([
    ...[...boards.deck, ...boards.sideboard].map(({ name }) => name),
    ...state.ignoredCards,
  ])
  let { queue, deferredCards } = state
  if (queue === record.after.queue && deferredCards === record.after.deferredCards) {
    queue = record.before.queue
    deferredCards = record.before.deferredCards
  } else {
    // The queue moved on since the add; return its cards and rank them again.
    const present = new Set(
      [...queue, ...deferredCards.map(({ card }) => card)].map(({ name }) => name),
    )
    const returning = [
      ...record.before.queue,
      ...record.before.deferredCards.map(({ card }) => card),
    ].filter(
      (card, index, cards) =>
        names.has(card.name) &&
        !present.has(card.name) &&
        !held.has(card.name) &&
        cards.findIndex(({ name }) => name === card.name) === index,
    )
    if (returning.length) {
      const candidates = [...returning, ...queue]
      const restored = { ...state, ...boards }
      queue = rankRecommendationCards(
        candidates,
        context(restored, candidates),
        state.includeCreature,
        rolesForCard,
      )
    }
  }
  return {
    ...done({ ...state, ...boards, decisions, queue, deferredCards, bulkAdd: null }),
    notice:
      record.kind === 'draft'
        ? 'Starting deck removed.'
        : `Removed ${plural(names.size, 'card')} added from the batch.`,
  }
}

const ownedState = ({ ownedCards, ownedRevision }: BuilderState) => ({ ownedCards, ownedRevision })

/**
 * A restored queue was ranked under whatever ownership mode the deck was saved with. Owned only
 * drops the unowned cards and, when it had to, rebuilds the pool so owned cards refill it.
 */
export function reconcileOwnership(state: BuilderState): BuilderState {
  const queue = filterByOwnership(state.queue, state.ownedCards, state.ownershipMode)
  if (queue.length === state.queue.length) return state
  return { ...state, queue, committedPoolKey: '', recommendationOptionsChanged: true }
}

/** A new owned list re-ranks recommendations whenever ownership affects them. */
function applyOwnedCards(state: BuilderState, list: OwnedCardList | null): BuilderState {
  return {
    ...state,
    ownedCards: ownedQuantities(list),
    ownedRevision: list?.updatedAt ?? '',
    recommendationOptionsChanged:
      state.recommendationOptionsChanged || state.ownershipMode !== 'ignore',
  }
}

function loadPool(
  state: BuilderState,
  action: Extract<BuilderAction, { type: 'poolLoaded' }>,
): BuilderState {
  return {
    ...state,
    hydrationBoundary: state.hydrationBoundary + 1,
    queue: action.queue,
    deferredCards: action.deferredCards,
    priceCappedFavourites: action.priceCappedFavourites ?? [],
    committedPoolKey: action.poolKey,
    recommendationOptionsChanged: false,
  }
}

/** No mutation, IDs, clock reads, storage, or live requests. */
function reduceBuilderAction(state: BuilderState, action: BuilderAction): BuilderActionResult {
  switch (action.type) {
    case 'settleFetch':
      return done(state)
    case 'poolLoaded':
      return done(loadPool(state, action))
    case 'startOver':
      return done(resetBuilder(state, action))
    case 'beginRecommendations':
      return {
        state: beginBuilderRecommendations(state, action),
        fetchRequests: [{ kind: 'pool', boundary: 'initialisation' }],
      }
    case 'chooseZone':
      return done({
        ...state,
        addZoneChoice: { zone: action.zone, full: state.deck.length >= 100 },
      })
    case 'promote':
      return applyPromotion(state, action)
    case 'discoverDoctor':
      return { state, fetchRequests: [{ kind: 'doctor-candidates', boundary: 'deckEdit' }] }
    case 'targets':
      return done({ ...state, deckTargets: { ...state.deckTargets, ...action.targets } })
    case 'hydrate':
      return done(applyBuilderHydration(state, action))
    case 'printing':
      return done(applyBuilderPrinting(state, action))
    case 'retryData':
      return done({ ...retryBuilderData(state), hydrationBoundary: state.hydrationBoundary + 1 })
    case 'restore':
      // Owned cards belong to the player, not to the restored deck.
      return done(reconcileOwnership({ ...action.state, ...ownedState(state) }))
    case 'ownedCards':
      return done(applyOwnedCards(state, action.list))
    case 'data':
      return done({ ...state, ...action.changes })
    case 'decide':
      return applyDecide(state, action)
    case 'ignoreReason':
      return applyIgnoreReason(state, action)
    case 'like':
      return applyLike(state, action)
    case 'theme':
      return applyTheme(state, action)
    case 'selectSubTheme':
      return applySelectSubTheme(state, action)
    case 'removeSubTheme':
      return applyRemoveSubTheme(state, action)
    case 'dismissSubTheme':
      return applyDismissSubTheme(state, action)
    case 'settings':
      return applySettings(state, action)
    case 'collectionMode':
      return applyCollectionMode(state, action)
    case 'toggleSet':
      return applyToggleSet(state, action)
    case 'focus':
      return applyFocus(state, action)
    case 'completeFocus':
      return applyCompleteFocus(state, action)
    case 'commitSettings':
      return applyCommitSettings(state, action)
    case 'nextBatch':
      return applyNextBatch(state, action)
    case 'addGuidance':
      return applyAddGuidanceOrAddCollection(state, action)
    case 'addCollection':
      return applyAddGuidanceOrAddCollection(state, action)
    case 'addSearch':
      return applyAddSearch(state, action)
    case 'addBasics':
      return applyAddBasics(state, action)
    case 'addOneBasic':
      return applyAddOneBasic(state, action)
    case 'removeCard':
      return applyRemoveCard(state, action)
    case 'moveCard':
      return applyMoveCard(state, action)
    case 'commanders':
      return applyCommanders(state, action)
    case 'doctorApply':
      return applyDoctorApply(state, action)
    case 'doctorUndo':
      return applyDoctorUndo(state, action)
    case 'addBatch':
    case 'buildStartingDeck':
    case 'undoBulkAdd':
      return reduceBulkAdd(state, action)
    case 'undoDecision':
    case 'setAside':
      return action.type === 'setAside' ? applySetAside(state, action) : applyUndoDecision(state)
  }
}

function reduceBulkAdd(
  state: BuilderState,
  action: Extract<BuilderAction, { type: 'addBatch' | 'buildStartingDeck' | 'undoBulkAdd' }>,
): BuilderActionResult {
  if (action.type === 'addBatch') return applyAddBatch(state)
  if (action.type === 'buildStartingDeck') return applyBuildStartingDeck(state, action)
  return applyUndoBulkAdd(state)
}

const commitsBatch = new Set<BuilderAction['type']>([
  'nextBatch',
  'settleFetch',
  'commitSettings',
  'focus',
  'completeFocus',
])

/** Reserve before transport and commit only a fully settled boundary. */
export function applyBuilderAction(
  state: BuilderState,
  action: BuilderAction,
): BuilderActionResult {
  const result = reduceWithFetches(state, action)
  if (
    result.state.deckFormat === 'brawl' &&
    (result.state.deck.length > 100 || result.state.sideboard.length > state.sideboard.length)
  )
    return invalid(state, 'Arena Brawl allows 100 cards and no sideboard. Remove a card first.')
  if (!state.lastDecision || result.error || !commitsBatch.has(action.type)) return result
  // Advancing ranks with the extra theme too, so an Off-theme ignore reinforced it as well.
  const extra =
    action.type === 'nextBatch' ? action.extraSubTheme : state.fetchBoundary?.extraSubTheme
  const lastDecision = commitDecisionRecord(state.lastDecision, state, result.state, [
    state.theme,
    ...state.activeSubThemes,
    ...(extra ? [extra] : []),
  ])
  return lastDecision === result.state.lastDecision
    ? result
    : { ...result, state: { ...result.state, lastDecision } }
}

function reduceWithFetches(state: BuilderState, action: BuilderAction): BuilderActionResult {
  // A reserved boundary owns hydration; an older initialisation response must not cancel it.
  if (action.type === 'hydrate' && state.fetchBoundary) return done(state)
  if (action.type === 'settleFetch') {
    const result = settleFetch(state, action.id, action.response)
    if (result.state === state) return result
    return finishFetchBoundary(result)
  }
  if (
    action.type === 'nextBatch' &&
    !state.recommendationOptionsChanged &&
    state.committedPoolKey === builderPoolKey(state)
  )
    return finishFetchBoundary(planFetches(state, action.extraSubTheme))
  const result = reduceBuilderAction(state, action)
  // A new commander, deck or pool invalidates the undo record's snapshots.
  if (
    !result.error &&
    ['startOver', 'beginRecommendations', 'commanders', 'promote'].includes(action.type)
  )
    result.state = { ...result.state, bulkAdd: null, lastDecision: null }
  if (['startOver', 'restore', 'beginRecommendations', 'poolLoaded'].includes(action.type))
    result.state = {
      ...result.state,
      fetchEpoch: state.fetchEpoch + 1,
      fetchBoundary: null,
      pendingFetches: [],
      localCandidateBuffer: action.type === 'restore' ? action.state.localCandidateBuffer : [],
    }
  if (
    result.state.fetchBoundary &&
    fetchGeneration(result.state) !== result.state.fetchBoundary.generation
  )
    result.state = { ...result.state, fetchBoundary: null, pendingFetches: [] }
  return result
}

function finishFetchBoundary(result: BuilderActionResult): BuilderActionResult {
  const { state } = result
  if (!state.fetchBoundary || state.pendingFetches.length) return result
  const extraSubTheme = state.fetchBoundary.extraSubTheme
  const advanced = reduceBuilderAction(
    { ...state, fetchBoundary: null },
    { type: 'nextBatch', extraSubTheme },
  )
  const blocked = [
    ...state.queue,
    ...advanced.state.deck,
    ...advanced.state.sideboard,
    ...advanced.state.deferredCards.map(({ card }) => card),
  ]
  const names = new Set([
    ...blocked.map(({ name }) => name.toLowerCase()),
    ...advanced.state.ignoredCards.map((name) => name.toLowerCase()),
  ])
  const oracles = new Set(blocked.flatMap(({ oracleId }) => oracleId ?? []))
  const additions = state.localCandidateBuffer.filter(
    (card) =>
      !names.has(card.name.toLowerCase()) && (!card.oracleId || !oracles.has(card.oracleId)),
  )
  advanced.state = {
    ...advanced.state,
    localCandidateBuffer: [],
    queue: mergeRecommendationCandidates(advanced.state.queue, additions),
  }
  const merged = mergeBoundaryResults(advanced.state, state.fetchBoundary.id)
  if (additions.length || merged.queue !== advanced.state.queue)
    advanced.state = {
      ...merged,
      queue: rankRecommendationCards(
        merged.queue,
        context(merged, merged.queue),
        merged.includeCreature,
        rolesForCard,
      ),
    }
  return advanced
}
