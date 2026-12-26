import { addPendingSubTheme } from './pending-sub-themes.ts'
import {
  openOwnedCard,
  resolveOwnedCards,
  saveOwnedCards,
  unrecognisedOwnedNames,
} from './owned-card-actions.ts'
import type { OwnedCard } from '../domain/owned-cards.ts'
import { rolesForCard } from '../deck-analysis.ts'
import { focusedRecommendations } from '../domain/recommendation-tuning.ts'
import { builderAction } from './builder-action.ts'
import { loadLandSearchCandidates } from './recommendation-actions.ts'
import type { BuilderSettings } from '../domain/builder-state.ts'
import { normalizeOpposingAnswerTargets } from '../domain/opposing-strategies.ts'
import { filterSettings } from '../domain/brackets.ts'
import type { PowerTarget, OpposingStrategy } from '../domain/recommendation-types.ts'
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef } from 'react'
import {
  fetchLocalCards,
  localCardIndexStatus,
  localCardsIfReady,
} from '../adapters/local-card-index.ts'
import { type TargetKey } from '../deck-analysis.ts'

import {
  cardText,
  rankRecommendationCards,
  selectBuilderTheme,
  type RecommendationStyle,
} from '../recommendations.ts'
import { randomItems } from '../domain/commander-catalog.ts'
import { playStyleSettings, type PlayStyle } from '../domain/play-style.ts'
import { scryfallImage, type Card, type ScryfallCard } from '../domain/card-model.ts'
import { fetchEdhrecCommander } from '../adapters/edhrec.ts'
import { loadComboIndex } from '../adapters/combo-index.ts'
import { deckPageTitle, type SavedDeck } from '../deck-state.ts'
import type { AutosavedDraft } from '../autosaves.ts'
import {
  fetchScryfallCard,
  fetchScryfallCardsByIdentifiers,
  fetchScryfallCollectionCards,
  fetchScryfallCollectionCount,
  fetchScryfallPrintings,
  fetchScryfallSets,
  searchScryfall,
  searchScryfallCached,
} from '../adapters/scryfall.ts'
import {
  clickCardImage as clickCardImageAction,
  chooseRoleFocus,
  clearCompletedRoleFocus,
  fanCards,
  nextBatch as nextBatchAction,
  refreshRecommendationSettings,
  resetFan,
} from '../features/builder/interactions.ts'
import { createActionHandlers } from './action-handlers.ts'
import { loadPrintings as loadPrintingsAction } from './printing-actions.ts'
import {
  fetchDeckDoctorCandidates,
  fetchDeckDoctorCommanders,
  start as startRecommendations,
  themeRecommendations,
  type RecommendationProgress,
} from './recommendation-actions.ts'
import { useAppEffects } from './useAppEffects.ts'
import { useSignatureRecommendations } from './useSignatureRecommendations.ts'
import { useCurrentCardData } from './useCurrentCardData.ts'
import type { ControllerState } from './useControllerState.ts'
import {
  appHistoryKey,
  chooseLandsOpen,
  readAppRoute,
  reviewRouteDepth,
  runOrConfirmReviewExit,
  writeAppRoute,
  type AppHistoryState,
  type AppModal,
  type AppView,
} from './routes.ts'

type AppState = ControllerState & Record<string, any>

type RoutingActions = ReturnType<typeof useRoutingActions>
type RemoteActions = ReturnType<typeof useRemoteActions>

function useRoutingActions(state: AppState) {
  function navigateView(view: AppView, modal: AppModal | null = null, replace = false) {
    const current = readAppRoute()
    const route = {
      app: appHistoryKey,
      view,
      modal,
      entry: Boolean(modal && !replace),
      reviewDepth: reviewRouteDepth(current, modal, replace),
      ...(modal === 'card' && state.activeModal === 'basics' ? { beneath: 'basics' as const } : {}),
    } satisfies AppHistoryState
    state.setShowBuilder(view === 'builder')
    state.setActiveModal(modal)
    if (!state.historyReady.current || (current?.view === view && current.modal === modal)) return
    writeAppRoute(route, replace)
  }
  const openModal = (modal: AppModal) =>
    navigateView(state.showBuilder ? 'builder' : 'start', modal)
  function closeModal(replace = false) {
    const current = readAppRoute()
    if (!replace && current?.modal && current.entry) {
      window.history.back()
      return
    }
    navigateView(current?.view ?? (state.showBuilder ? 'builder' : 'start'), null, true)
  }
  function cancelReviewNavigation() {
    state.reviewNavigation.current = null
    state.setShowReviewExitPrompt(false)
  }
  function confirmReviewNavigation() {
    const direction = state.reviewNavigation.current
    if (!direction || !state.showReviewExitPrompt) return
    state.reviewNavigation.current = null
    if (typeof direction === 'function') {
      state.pendingReviewChanges.current = false
      state.setShowReviewExitPrompt(false)
      direction()
      return
    }
    state.reviewNavigationAllowed.current = true
    state.pendingReviewChanges.current = false
    state.setShowReviewExitPrompt(false)
    if (direction === 'back') window.history.back()
    else window.history.forward()
  }
  function requestReviewExit(exit: () => void) {
    runOrConfirmReviewExit(state.pendingReviewChanges.current, exit, (pendingExit) => {
      state.reviewNavigation.current = pendingExit
      state.setShowReviewExitPrompt(true)
    })
  }
  return {
    navigateView,
    openModal,
    closeModal,
    requestReviewExit,
    cancelReviewNavigation,
    confirmReviewNavigation,
  }
}

async function startInWorkspace(
  state: AppState,
  deps: Parameters<typeof startRecommendations>[0],
  name: string,
  preserveDeck: boolean,
  progress?: RecommendationProgress,
  newFormat = state.newDeckFormat,
) {
  if (!name.trim()) return false
  if (!preserveDeck) {
    if (!(await state.workspace.begin())) return false
    state.setActiveSavedDeckId('')
    state.setDeckName('')
    if (!deps.prepareFirstBatch) state.resetFirstUse()
  }
  const buildIdentity = preserveDeck
    ? undefined
    : { id: crypto.randomUUID(), today: new Date().toISOString().slice(0, 10) }
  return startRecommendations(
    {
      ...deps,
      deckFormat: preserveDeck ? state.deckFormat : newFormat,
      buildIdentity,
      today: buildIdentity?.today ?? deps.today,
    },
    name,
    preserveDeck,
    progress,
  )
}

function signatureBatchCommitted(
  state: AppState,
  loadPrintings: (cards: Card[], preferredSet: string) => Promise<void>,
) {
  const next = state.getBuilderState()
  state.setBatchAnnouncement(`Recommendation batch ${next.batchNumber} loaded.`)
  void loadPrintings(
    focusedRecommendations(next.queue, next.focusedRole, rolesForCard).slice(0, 8),
    next.collectionSets[0] || next.preferredPrintSet,
  )
}

/**
 * Saves keep only the chosen printing, so a restored batch reloads its alternates once per
 * workspace or draft load. Batch commits load their own printings, so a busy builder skips this.
 */
function useRestoredPrintings(
  state: AppState,
  loadPrintings: (cards: Card[], preferredSet: string) => Promise<void>,
) {
  const load = useEffectEvent(() => {
    const builder = state.getBuilderState()
    if (state.recommendationState !== 'idle' || builder.fetchBoundary) return
    void loadPrintings(
      focusedRecommendations(builder.queue, builder.focusedRole, rolesForCard).slice(0, 8),
      builder.collectionSets[0] || builder.preferredPrintSet,
    ).catch(() => undefined)
  })
  useEffect(() => load(), [state.autosave.id, state.signatureEpoch])
}

async function loadBasicLandPrintings(
  name: string,
  onPage?: (loaded: ScryfallCard[], total: number) => void,
) {
  // A stalled request ends in the dialog's retry state instead of loading forever.
  const signal = AbortSignal.timeout(60_000)
  const basic = await fetchScryfallCard(name, fetch, signal)
  const printings = (
    await fetchScryfallPrintings(basic.prints_search_uri, fetch, signal, (cards, total) =>
      onPage?.(cards.filter(scryfallImage), total),
    )
  ).filter(scryfallImage)
  if (!printings.length) throw new Error(`No ${name} printings loaded`)
  return printings
}

/** The printing Choose lands adds when no art is picked; the session cache shares it with the add. */
const loadDefaultBasicLand = (name: string) => fetchScryfallCard(name)

// Stable identity lets candidate-source caches survive controller renders.
const cachedCandidateSearch = (
  query: string,
  signal?: AbortSignal,
  order?: string,
  maxPages?: number,
) => searchScryfallCached(query, fetch, signal, order, maxPages)

/** What the history listener reads and sets to apply Back, Forward and typed routes. */
function routeEffectDeps(state: AppState) {
  return {
    initialRoute: state.initialRoute,
    savedCommander: state.savedCommander,
    historyReady: state.historyReady,
    setShowBuilder: state.setShowBuilder,
    setActiveModal: state.setActiveModal,
    setBuilderModeReturn: state.setBuilderModeReturn,
    readRoute: readAppRoute,
    writeRoute: writeAppRoute,
    appHistoryKey,
    pendingReviewChanges: state.pendingReviewChanges,
    reviewNavigation: state.reviewNavigation,
    reviewNavigationAllowed: state.reviewNavigationAllowed,
    setShowReviewExitPrompt: state.setShowReviewExitPrompt,
    setPendingSharePayload: state.setPendingSharePayload,
    openOwnedCardsLink: state.openOwnedCardsLink,
  }
}

function useRemoteActions(state: AppState, routing: RoutingActions) {
  const recommendationRequest = useRef(0)
  useCurrentCardData(state)
  const loadPrintings = (
    cards: Card[],
    preferredSet = '',
    selectedCollectionSets = state.collectionSets,
    selectedCollectionMode = state.collectionMode,
  ) =>
    loadPrintingsAction(
      { ...state, ...routing, fetchPrintings: fetchScryfallPrintings },
      cards,
      preferredSet,
      selectedCollectionSets,
      selectedCollectionMode,
    )
  useSignatureRecommendations(state, () => signatureBatchCommitted(state, loadPrintings))
  useRestoredPrintings(state, loadPrintings)
  useAppEffects({
    ...routeEffectDeps(state),
    setSetOptions: state.setSetOptions,
    recommendationState: state.recommendationState,
    currentDeckState: state.currentDeckState,
    workspace: state.workspace,
    deckName: state.deckName,
    showBuilder: state.showBuilder,
    openModal: routing.openModal,
    commander: state.commander,
    deck: state.deck,
    skipCompletionReviewDecks: state.skipCompletionReviewDecks,
    activeSavedDeck: state.activeSavedDeck,
    savedDeckChanged: state.savedDeckChanged,
    deckPageTitle,
    commanderDetails: state.commanderDetails,
    builderState: state.builderState,
    getBuilderState: state.getBuilderState,
    dispatchBuilder: state.dispatchBuilder,
    fetchCard: (name: string, signal?: AbortSignal) => fetchScryfallCard(name, fetch, signal),
    fetchPrintings: fetchScryfallPrintings,
    fetchCards: fetchScryfallCardsByIdentifiers,
    fetchSets: fetchScryfallSets,
    activeModal: state.activeModal,
    collectionSets: state.collectionSets,
    collectionMode: state.collectionMode,
    excludeGameChangers: state.excludeGameChangers,
    excludeTutors: state.excludeTutors,
    excludeExtraTurns: state.excludeExtraTurns,
    excludeUnreleased: state.excludeUnreleased,
    today: state.today,
    setCollectionPoolSize: state.setCollectionPoolSize,
    fetchCollectionCount: fetchScryfallCollectionCount,
    fetchSearch: (query: string, signal?: AbortSignal, order?: string) =>
      searchScryfall(query, fetch, signal, order),
  })
  const recommendationDeps = {
    ...state,
    recommendationRequest,
    ...routing,
    activeModal: state.activeModal,
    // Cached so a sub-theme prefetch is reused when the pool rebuilds.
    searchCards: cachedCandidateSearch,
    fetchLocalCards,
    localCardsIfReady,
    localCardIndexStatus,
    loadComboIndex,
    fetchCollection: fetchScryfallCollectionCards,
    fetchEdhrec: fetchEdhrecCommander,
    fetchCard: fetchScryfallCard,
    fetchPrintings: fetchScryfallPrintings,
    fetchCards: fetchScryfallCardsByIdentifiers,
    cardText,
    loadPrintings,
    rankRecommendationCards,
  }
  const start = (name: string, preserveDeck = false, progress?: RecommendationProgress) =>
    startInWorkspace(state, recommendationDeps, name, preserveDeck, progress)
  return {
    loadPrintings,
    loadBasicLandPrintings,
    loadDefaultBasicLand,
    loadBasicsFromSet: (set: string) => searchScryfallCached(`set:${set} t:basic`, fetch),
    recommendationDeps,
    start,
    prepareCommander: (name: string, format = state.newDeckFormat) =>
      startInWorkspace(
        state,
        { ...recommendationDeps, prepareFirstBatch: true },
        name,
        false,
        undefined,
        format,
      ),
    firstBatch: (settings: ReturnType<typeof playStyleSettings>) =>
      startRecommendations({ ...recommendationDeps, ...settings }, state.commander, true),
  }
}

function useStartActions(state: AppState, routing: RoutingActions, remote: RemoteActions) {
  function chooseTheme(name: string) {
    builderAction(state, { type: 'theme', theme: state.theme === name ? '' : name })
  }
  function toggleColour(colour: string) {
    state.setColours((selected: string[]) =>
      selected.includes(colour)
        ? selected.filter((item) => item !== colour)
        : [...selected, colour],
    )
  }
  /** Starts a new deck, replacing any deck or recommendations still loading. */
  async function chooseCommander(name: string, format = state.newDeckFormat) {
    if (!name.trim()) return false
    state.resetFirstUse()
    state.setAwaitingPlayStyle(true)
    const prepared = await remote.prepareCommander(name, format)
    // A replaced choice also resolves false; it must not clear the newer choice's pending batch.
    if (prepared) state.setFirstBatchPending(true)
    return prepared
  }
  async function beginFirstBatch(style?: PlayStyle) {
    const current = {
      powerTarget: state.powerTarget,
      recommendationStyle: state.recommendationStyle,
      excludeGameChangers: state.excludeGameChangers,
      limitGameChangers: state.limitGameChangers,
      excludeTutors: state.excludeTutors,
      excludeExtraTurns: state.excludeExtraTurns,
    }
    const settings = style ? playStyleSettings(current, style) : current
    if (style) builderAction(state, { type: 'settings', settings })
    state.setAwaitingPlayStyle(false)
    state.setPlayStyleSkippedBatch(style ? null : 1)
    state.setNewDeckGuidePending(true)
    state.setFirstBatchFocusPending(true)
    return remote.firstBatch(settings)
  }
  function choosePowerTarget(target: PowerTarget) {
    builderAction(state, { type: 'settings', settings: filterSettings(target) })
  }
  async function retryEdhrec() {
    if (
      state.edhrecRetryInFlight.current ||
      state.edhrecRetryRemaining > 0 ||
      state.recommendationState !== 'idle'
    )
      return
    state.edhrecRetryInFlight.current = true
    state.setEdhrecRetryAttempt((attempt: number) => attempt + 1)
    state.setEdhrecRetryRemaining(Math.min(60, 5 * 2 ** state.edhrecRetryAttempt))
    try {
      await remote.start(state.commander, true)
    } finally {
      state.edhrecRetryInFlight.current = false
    }
  }
  return {
    ...routing,
    ...remote,
    chooseTheme,
    declareTheme: (theme: string) => builderAction(state, { type: 'theme', theme }),
    toggleColour,
    chooseCommander,
    beginFirstBatch,
    choosePowerTarget,
    retryEdhrec,
  }
}

function useRecommendationInteractions(state: AppState, remote: RemoteActions) {
  const recommendationRefreshInFlight = useRef(false)
  const pendingPriceCapAnnouncement = useRef<string | null>(null)
  const interactionDeps = {
    ...remote.recommendationDeps,
    start: remote.start,
    recommendationRefreshInFlight,
  }
  const applySettings = useEffectEvent(async () => {
    try {
      await refreshRecommendationSettings(interactionDeps)
    } finally {
      if (pendingPriceCapAnnouncement.current) {
        state.setBatchAnnouncement(pendingPriceCapAnnouncement.current)
        pendingPriceCapAnnouncement.current = null
      }
    }
  })
  useEffect(() => {
    if (
      state.showBuilder &&
      !state.awaitingPlayStyle &&
      state.activeModal !== 'recommendation-settings' &&
      state.activeModal !== 'owned-cards' &&
      state.recommendationOptionsChanged &&
      state.recommendationState === 'idle'
    )
      void applySettings()
  }, [
    state.activeModal,
    state.awaitingPlayStyle,
    state.recommendationOptionsChanged,
    state.recommendationState,
    state.showBuilder,
  ])
  const clearCompletedFocus = useEffectEvent(() => {
    void clearCompletedRoleFocus(interactionDeps)
  })
  useEffect(() => {
    clearCompletedFocus()
  }, [
    state.deck,
    state.deckTargets,
    state.focusedRole,
    state.recommendationOptionsChanged,
    state.recommendationState,
  ])
  return {
    ...interactionDeps,
    announcePriceCap: (price: number | null) => {
      pendingPriceCapAnnouncement.current =
        price === null ? 'Price cap cleared.' : `Price cap set to $${price}.`
    },
  }
}

// The pool rebuilds on Next recommendations; warm the search cache now so that rebuild is quick.
function queueSubTheme(
  state: AppState,
  remote: RemoteActions,
  name: string,
  { theme, activeSubThemes }: { theme: string; activeSubThemes: string[] },
) {
  state.setPendingSubThemes((t: string[]) => addPendingSubTheme(t, name))
  void themeRecommendations(
    { ...remote.recommendationDeps, theme, activeSubThemes, pendingLocal: [] },
    state.commanderDetails?.colours ?? [],
    [theme, ...activeSubThemes],
  ).catch(() => {})
}

function ownedCardActions(state: AppState, routing: RoutingActions, remote: RemoteActions) {
  const deps = {
    ...remote.recommendationDeps,
    ...state,
    openModal: (_deps: unknown, modal: AppModal) => routing.openModal(modal),
  }
  return {
    saveOwnedCards: (cards: OwnedCard[] | null) => saveOwnedCards(deps, cards),
    unrecognisedOwnedNames: (cards: OwnedCard[]) => unrecognisedOwnedNames(deps, cards),
    openOwnedCard: (name: string) => openOwnedCard(deps, name),
    openCardByName: (name: string) => openOwnedCard(deps, name),
    resolveOwnedCards: (cards: OwnedCard[]) => resolveOwnedCards(deps, cards),
  }
}

// Role targets and expected-opponent answer targets (#565) re-rank recommendations like settings.
function targetActions(state: AppState) {
  return {
    chooseDeckTarget: (key: TargetKey, value: number) =>
      builderAction(state, (builder) => ({
        type: 'settings',
        settings: {
          deckTargets: { ...builder.deckTargets, [key]: value },
        },
      })),
    chooseOpposingAnswerTarget: (strategy: OpposingStrategy, value: number) =>
      builderAction(state, (builder) => ({
        type: 'settings',
        settings: {
          opposingAnswerTargets: normalizeOpposingAnswerTargets({
            ...builder.opposingAnswerTargets,
            [strategy]: value,
          }),
        },
      })),
  }
}

function useBuilderActions(state: AppState, routing: RoutingActions, remote: RemoteActions) {
  const chooseSubTheme = (name: string) => {
    const selection = selectBuilderTheme(state, name)
    builderAction(state, { type: 'selectSubTheme', name })
    if (selection.refreshRecommendations) queueSubTheme(state, remote, name, selection)
    state.setShowSubThemePicker(false)
    state.setSubThemeSearch('')
  }
  const chooseOptions = (settings: Partial<BuilderSettings>) =>
    builderAction(state, { type: 'settings', settings })
  const chooseRecommendationStyle = (style: RecommendationStyle) =>
    chooseOptions({ recommendationStyle: style })
  const chooseCollectionMode = (mode: 'none' | 'prefer' | 'only') => {
    builderAction(state, { type: 'collectionMode', mode })
    state.setCollectionPoolSize(null)
  }
  function toggleCollectionSet(code: string) {
    builderAction(state, { type: 'toggleSet', code })
    state.setCollectionPoolSize(null)
  }
  async function browseCollection() {
    if (!state.collectionSets.length) return
    state.setShowCollectionBrowser(true)
    state.setCollectionBrowserState('loading')
    state.setCollectionBrowserError('')
    try {
      const cards = await fetchScryfallCollectionCards(
        state.commanderDetails?.colours ?? [],
        state.collectionSets,
        {
          deckFormat: state.deckFormat,
          excludeGameChangers: state.excludeGameChangers,
          excludeTutors: state.excludeTutors,
          excludeExtraTurns: state.excludeExtraTurns,
          excludeUnreleased: state.excludeUnreleased,
          today: state.today,
        },
      )
      state.setCollectionBrowserCards(randomItems(cards, cards.length))
      state.setCollectionPoolSize(cards.length)
      state.setCollectionBrowserState('idle')
    } catch (error) {
      state.setCollectionBrowserState('error')
      state.setCollectionBrowserError(
        error instanceof Error ? error.message : 'Collection unavailable',
      )
    }
  }
  const actions = createActionHandlers({
    ...remote.recommendationDeps,
    ...state,
    openModal: (_deps: unknown, modal: AppModal) => routing.openModal(modal),
    closeModal: (replace = false) => routing.closeModal(replace),
    navigateView: (_deps: unknown, view: AppView, modal: AppModal | null = null, replace = false) =>
      routing.navigateView(view, modal, replace),
    start: remote.start,
    beginWorkspace: () => state.workspace.begin(),
  })
  const loadWorkspaceDeck = async (saved: SavedDeck | AutosavedDraft) => {
    const draft = 'version' in saved ? saved : undefined
    if (!(await state.workspace.begin(draft))) return
    state.resetFirstUse()
    actions.loadSavedDeck(
      draft ? { ...draft, id: '', state: { ...draft.state, savedDeckId: '' } } : saved,
    )
  }
  const interactionDeps = useRecommendationInteractions(state, remote)
  return {
    ...actions,
    loadBasicLandPrintings: remote.loadBasicLandPrintings,
    loadDefaultBasicLand: remote.loadDefaultBasicLand,
    loadBasicsFromSet: remote.loadBasicsFromSet,
    loadAutosave: loadWorkspaceDeck,
    loadSavedDeck: loadWorkspaceDeck,
    chooseSubTheme,
    chooseRecommendationStyle,
    chooseOptions,
    ...targetActions(state),
    chooseMaxPrice: (price: number | null) => {
      interactionDeps.announcePriceCap(price)
      chooseOptions({ maxPrice: price })
    },
    chooseRoleFocus: (role: TargetKey | null) => chooseRoleFocus(interactionDeps, role),
    chooseCollectionMode,
    toggleCollectionSet,
    browseCollection,
    ...ownedCardActions(state, routing, remote),
    fanCards,
    resetFan,
    clickCardImage: (event: any, card: Card) => clickCardImageAction(event, card, actions.decide),
    nextBatch: (extraSubTheme = '') => nextBatchAction(interactionDeps, extraSubTheme),
    fetchDeckDoctorCandidates: () => fetchDeckDoctorCandidates(interactionDeps),
    fetchDeckDoctorCommanders: () => fetchDeckDoctorCommanders(interactionDeps),
  }
}

export function useAppActions(state: AppState) {
  const latest = useRef(state)
  useLayoutEffect(() => {
    latest.current = state
  }, [state])
  const getCurrentState = useCallback(() => latest.current, [])
  const appState = { ...state, getCurrentState }
  const routing = useRoutingActions(appState)
  const remote = useRemoteActions(appState, routing)
  const searchLands = useEffectEvent(() =>
    loadLandSearchCandidates({
      ...remote.recommendationDeps,
      ...appState,
    }),
  )
  // Card details over Choose lands keep it open, so closing them does not search again.
  const landsOpen = chooseLandsOpen(state.activeModal, state.builderModeReturn)
  useEffect(() => {
    if (landsOpen) void searchLands()
  }, [landsOpen, state.deck, state.theme, state.activeSubThemes])
  const resumeFirstBatch = useEffectEvent(() => remote.start(state.commander, true))
  useEffect(() => {
    // A prepared draft resumes its first batch once its play style is chosen or skipped (A14, #490).
    if (
      state.showBuilder &&
      state.firstBatchPending &&
      !state.awaitingPlayStyle &&
      state.recommendationState === 'idle'
    )
      void resumeFirstBatch()
  }, [
    state.showBuilder,
    state.firstBatchPending,
    state.awaitingPlayStyle,
    state.recommendationState,
  ])
  useEffect(() => {
    if (
      !state.showBuilder ||
      state.activeModal ||
      state.recommendationState !== 'idle' ||
      !state.queue.length
    )
      return
    if (state.firstBatchFocusPending) {
      document.getElementById('recommendation-batch-title')?.focus()
      state.setFirstBatchFocusPending(false)
    }
    if (state.newDeckGuidePending) {
      state.setNewDeckGuidePending(false)
      if (state.introGuideRequested) {
        state.setIntroGuideRequested(false)
        state.setShowIntroGuide(true)
      }
    }
  }, [
    state.showBuilder,
    state.activeModal,
    state.recommendationState,
    state.queue.length,
    state.firstBatchFocusPending,
    state.newDeckGuidePending,
    state.introGuideRequested,
    state.setFirstBatchFocusPending,
    state.setNewDeckGuidePending,
    state.setIntroGuideRequested,
    state.setShowIntroGuide,
  ])

  const startActions = useStartActions(appState, routing, remote)
  const builderActions = useBuilderActions(appState, routing, remote)
  const openSharedDeck = useEffectEvent((payload: string) => builderActions.openSharedDeck(payload))
  const { pendingSharePayload, setPendingSharePayload } = state
  useEffect(() => {
    if (pendingSharePayload === null) return
    setPendingSharePayload(null)
    void openSharedDeck(pendingSharePayload)
  }, [pendingSharePayload, setPendingSharePayload])

  return { ...startActions, ...builderActions }
}
