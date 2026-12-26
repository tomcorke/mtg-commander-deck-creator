import { openPower } from '../../domain/brackets.ts'
import { LandDropContext } from './LandDropContext.tsx'
import { finishLabel } from '../../domain/printing.ts'
import type { BatchRevealState } from './reveal-batch.ts'
import { RecommendationBatch } from './RecommendationBatch.tsx'
import { BulkActions, UndoStatusLine } from './BulkActions.tsx'
import { bulkAddStatus } from '../../domain/bulk-add.ts'
import {
  decisionUndoStatus,
  setAsideCards,
  type DecisionUndoRecord,
} from '../../domain/decision-undo.ts'
import { SetAsideDialog } from './SetAsideDialog.tsx'
import { FinishFilters } from '../../shared/FinishFilters.tsx'
import type { BuilderAction } from '../../domain/builder-state.ts'
import { creatureTypeForTheme, hasTag } from '../../domain/creature-types.ts'
import {
  startTransition,
  useEffect,
  useOptimistic,
  useRef,
  useState,
  type CSSProperties,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react'

import {
  type Card,
  type CommanderDetails,
  type DeckCard,
  type ScryfallCard,
} from '../../domain/card-model.ts'
import { commanderNames, colourNames } from '../../domain/commander-catalog.ts'
import { commanderPromotionInfo } from '../../domain/commander-promotion.ts'
import { type CollectionMode, type RecommendationStyle } from '../../recommendations.ts'
import {
  analyseDeck,
  curveBucket,
  type DeckTargets,
  type ManaColour,
  manaGuidanceSymbols,
  rolesForCard,
  targetKeys,
  targetLabels,
  type TargetKey,
  addsToSideboard,
  type AddZone,
} from '../../deck-analysis.ts'
import {
  hasWaitingFocusedRecommendations,
  ignoreReasons as quickIgnoreReasons,
  suggestedPriceCap,
  type IgnoreReason,
} from '../../domain/recommendation-tuning.ts'
import type {
  DeferredCard,
  RecommendationScoreBreakdown,
} from '../../domain/recommendation-types.ts'
import type { DeckReviewFilter } from '../../deck-review.ts'
import { ArtLoading, FinishedCardImage } from '../../shared/CardArt.tsx'
import { CardPriceLink } from '../../shared/CardDetails.tsx'
import { CardReference } from '../../shared/CardReference.tsx'
import { CardTile } from '../../shared/CardTile.tsx'
import { SmallCardImage } from '../../shared/SmallCardImage.tsx'
import { useStoredOption } from '../../shared/hooks.ts'
import { ManaSymbols, OracleText } from '../../shared/ManaSymbols.tsx'
import { CommanderPromotion } from '../../shared/CommanderPromotion.tsx'
import { ScoreBreakdown } from '../score/ScoreBreakdown.tsx'
import { appTerms } from '../../domain/glossary.ts'
import { CommanderCardArt } from './CommanderCardArt.tsx'
import { ManaCurve } from './ManaCurve.tsx'
import { CommanderSummary } from './CommanderSummary.tsx'
import { BasicLandDialog } from './BasicLandDialog.tsx'
import { CollectionBrowserDialog } from './CollectionBrowserDialog.tsx'
import { HealthLane } from './HealthLane.tsx'
import { GenericPickNote } from './GenericPickNote.tsx'
import { ComboOfferNote } from './ComboOfferNote.tsx'
import { ThemeAlternativeNote } from './ThemeAlternativeNote.tsx'
import { FavouriteHolds } from './FavouriteHolds.tsx'
import type { FavouriteHoldFacts } from './favourite-hold-copy.ts'
import type { FavouriteHold } from '../../domain/favourite-holds.ts'
import { TargetCount, ThemeTargetRow } from './ThemeTargetRow.tsx'
import { deckTargetActions, landGuidanceLaterNote } from './deck-target-actions.ts'
import { AddZoneToggle } from '../../shared/AddZoneToggle.tsx'
import { useVisualPreferences } from '../../shared/VisualPreferencesContext.tsx'
import { openSectionsWithHighlights } from './deck-section-highlight.ts'
import { DeckBoardLayout, type DeckBoardGroup } from './DeckBoardLayout.tsx'

import { recommendationDataError } from '../../domain/deck-data-status.ts'
import type { BasicLandCount, LandPlan } from '../../domain/land-plan.ts'
import { DeckPrice } from '../../shared/DeckPrice.tsx'
import { OwnedBadge } from '../../shared/OwnedBadge.tsx'
import { activeOwnershipMode } from '../../domain/owned-cards.ts'

type AnyFunction = (...args: any[]) => any

const manaGuidanceName = (symbol: string) =>
  colourNames[symbol] ?? (symbol === 'C' ? 'Colourless' : 'Snow')

type BuilderViewModel = {
  [key: string]: any
  appHeader: ReactNode
  exportModal: ReactNode
  changeCommander: ReactNode
  activeModal: string | null
  activeSubThemes: string[]
  analysis: ReturnType<typeof analyseDeck>
  basicLandState: 'idle' | 'loading' | 'error'
  basicLandError: string
  basicLands: { name: string; count: number }[]
  landGap: number
  landPlan: LandPlan<Card> | null
  landPlanBasics: (chosen: Card[]) => BasicLandCount[]
  showLandFill: boolean
  batchAnnouncement: string
  batchNumber: number
  calculatedLandTarget: number
  collectionBrowserCards: ScryfallCard[]
  collectionBrowserError: string
  collectionBrowserMana: string
  collectionBrowserState: 'idle' | 'loading' | 'error'
  collectionBrowserType: string
  collectionError: string
  collectionMode: CollectionMode
  collectionPoolSize: number | null
  collectionSets: string[]
  collectionSetLabel: (code: string) => string
  commander: string
  commanderDetails: CommanderDetails | null
  deckReviewFilter: DeckReviewFilter | null
  decisions: Record<string, 'add' | 'later' | 'ignore'>
  ignoreReasons: Record<string, IgnoreReason>
  ignoredCards: string[]
  ignoredDetails: Card[]
  preferenceScores: Record<string, number>
  lastDecision: DecisionUndoRecord | null
  focusedRole: TargetKey | null
  chooseRoleFocus: (role: TargetKey | null) => Promise<void>
  chooseMaxPrice: (price: number | null) => void
  deck: DeckCard[]
  deckCards: DeckCard[]
  deckTargets: DeckTargets
  deferredCards: DeferredCard<Card>[]
  displayedTypeCounts: readonly (readonly [string, number])[]
  filteredCollectionCards: ScryfallCard[]
  filteredSubThemes: string[]
  groupedBasics: { name: string; cards: { card: DeckCard; index: number }[] }[]
  deckGroups: {
    section: string
    cards: { card: DeckCard; index: number }[]
    count: number
  }[]
  guidance: { key: string; strong: boolean; text: string }[]
  healthSuggestions: Card[]
  favouriteHolds: FavouriteHold<Card>[]
  favouriteHoldFacts: FavouriteHoldFacts
  favouriteHoldCommander: string
  highlightedManaValue: number | null
  inferredSubThemes: string[]
  legalBasicNames: string[]
  liked: string[]
  limitedRecommendations: boolean
  loadingArt: string
  manaColours: readonly ManaColour[]
  maxTypeCount: number
  missingHealthRoles: string[]
  pairCards: Card[]
  pendingRemoval: number | null
  queue: Card[]
  recommendationLoadingStep: 'commander' | 'recommendations'
  recommendationLoadingTitle: string
  recommendationSettingsSummary: string
  recommendationState: 'idle' | 'loading' | 'error'
  recommendationStyle: RecommendationStyle
  maxPrice: number | null
  scoredBatch: { card: Card; score: RecommendationScoreBreakdown }[]
  search: string
  sideboard: DeckCard[]
  chooseAddZone: (zone: AddZone) => void
  showBasicLands: boolean
  showCollectionBrowser: boolean
  showSubThemePicker: boolean
  subThemeSearch: string
  synergyPair: { cards: Card[]; explanation: string } | null
  theme: string
  toggleCollectionSet: (code: string) => void
  start: AnyFunction
  pendingSubThemes: string[]
  dispatchBuilder: (action: BuilderAction) => void
  setBasicLandState: (value: 'idle' | 'loading' | 'error') => void
  setCollectionBrowserMana: Dispatch<SetStateAction<string>>
  setCollectionBrowserType: Dispatch<SetStateAction<string>>
  setDeckReviewFilter: Dispatch<SetStateAction<DeckReviewFilter | null>>
  setHighlightedManaValue: Dispatch<SetStateAction<number | null>>
  setPendingRemoval: Dispatch<SetStateAction<number | null>>
  setShowCollectionBrowser: Dispatch<SetStateAction<boolean>>
  setShowSubThemePicker: Dispatch<SetStateAction<boolean>>
  setSubThemeSearch: Dispatch<SetStateAction<string>>
}

/** The unmet role target with the lowest share filled, for the narrow-screen deck bar. */
function neediestTarget(counts: DeckTargets, targets: DeckTargets) {
  return targetKeys
    .filter((key) => counts[key] < targets[key])
    .sort((a, b) => counts[a] / targets[a] - counts[b] / targets[b])[0]
}

function recommendationReason(
  card: Card,
  explanation: { label: string; sentence: string; themeFit?: true; answers?: true },
  selected: DeckCard[],
  onOpen: (card: DeckCard) => void,
) {
  const evidence = card.seedEvidence?.[0]
  if (!evidence || !card.reason.startsWith('Seen with ')) return explanation
  const seed = selected.find(({ name }) => name === evidence.seed)
  const decks = evidence.decks
    ? ` in ${evidence.decks.toLocaleString('en')} deck${evidence.decks === 1 ? '' : 's'} on EDHREC`
    : ''
  const engine = seed ? (
    <>
      Played with <CardReference card={seed} onOpen={() => onOpen(seed)} />
      {decks}, which is in your deck.
    </>
  ) : (
    'Often played with a card you picked earlier.'
  )
  // Theme fit (#501) and expected-opponent answers (#503) stay first; the engine evidence follows.
  if (explanation.themeFit || explanation.answers)
    return {
      label: explanation.label,
      sentence: (
        <>
          <OracleText text={explanation.sentence} /> {engine}
        </>
      ),
    }
  return { label: 'Deck engine', sentence: engine }
}

// eslint-disable-next-line max-lines-per-function, sonarjs/cognitive-complexity -- Keep the established builder composition intact; extracted dialogs own their interactions, and callback rules stay active.
export function BuilderView({ model }: { model: BuilderViewModel }) {
  const { cardEffects, commanderStyling, darkMode } = useVisualPreferences()
  const [deckTiles, setDeckTiles] = useStoredOption('deckBoardTiles', () => false)
  // One deck-board entry: the compact row, or a CardTile with the same reference, mana and actions.
  const deckEntry = (
    card: DeckCard,
    location: Parameters<typeof openDeckCard>[1],
    reference: ReactNode,
    mana: ReactNode,
    actions?: ReactNode,
  ) =>
    deckTiles ? (
      <CardTile
        size="small"
        className="deck-tile"
        art={
          <button
            className="deck-tile-art"
            type="button"
            aria-label={`Show details for ${card.name}`}
            onClick={() => openDeckCard(card, location)}
          >
            <SmallCardImage image={card.image} placement="reference" />
          </button>
        }
        name={reference}
        actions={actions}
      >
        {mana}
      </CardTile>
    ) : (
      <>
        {reference}
        <span className="deck-card-meta">
          {mana}
          {actions}
        </span>
      </>
    )
  const {
    appHeader,
    exportModal,
    activeModal,
    activeSubThemes,
    pendingSubThemes,
    addBasicLands,
    addCollectionCard,
    addOneBasic,
    addRecommendationCard,
    analysis,
    basicLandState,
    basicLandError,
    basicLands,
    landGap,
    landPlan,
    landPlanBasics,
    showLandFill,
    batchAnnouncement,
    batchNumber,
    calculatedLandTarget,
    explainRecommendation,
    themeAlternative,
    cardSearchButton,
    chooseSubTheme,
    clickCardImage,
    closeModal,
    collectionBrowserCards,
    collectionBrowserError,
    collectionBrowserMana,
    collectionBrowserState,
    collectionBrowserType,
    collectionError,
    collectionMode,
    collectionPoolSize,
    collectionSets,
    collectionSetLabel,
    commander,
    commanderDetails,
    cycleCommanderPrinting,
    cyclePrinting,
    deckReviewFilter,
    decide,
    decisions,
    ignoreReasons,
    focusedRole,
    chooseRoleFocus,
    chooseMaxPrice,
    loadBasicLandPrintings,
    loadDefaultBasicLand,
    loadBasicsFromSet,
    deck,
    deckCardModal,
    deckCards,
    deckDoctorHistory,
    deckTargets,
    deferredCards,
    edhrecRetryRemaining,
    displayedTypeCounts,
    fanCards,
    filteredCollectionCards,
    filteredSubThemes,
    groupedBasics,
    deckGroups,
    guidance,
    healthSuggestions,
    highlightedManaValue,
    importModal,
    inferredSubThemes,
    legalBasicNames,
    liked,
    limitedRecommendations,
    loadingArt,
    manaColours,
    maxTypeCount,
    missingHealthRoles,
    moveSideboardCard,
    nextBatch,
    openCollectionCard,
    openCommanderCard,
    openGuidanceCard,
    openDeckCard,
    promoteToCommander,
    openModal,
    pendingRemoval,
    queue,
    recommendationLoadingStep,
    recommendationLoadingTitle,
    recommendationSettingsModal,
    recommendationSettingsSummary,
    recommendationState,
    recommendationStyle,
    maxPrice,
    removeDeckCard,
    removeSideboardCard,
    resetFan,
    dispatchBuilder,
    retryEdhrec,
    savedDecksModal,
    scoredBatch,
    setBasicLandState,
    setCollectionBrowserMana,
    setCollectionBrowserType,
    setDeckReviewFilter,
    setDeckDoctorError,
    setHighlightedManaValue,
    setPendingRemoval,
    setShowCollectionBrowser,
    setShowSubThemePicker,
    setSubThemeSearch,
    showBasicLands,
    showCollectionBrowser,
    showSubThemePicker,
    sideboard,
    changeCommander,
    subThemeSearch,
    pairCards,
    synergyPair,
    start,
    theme,
    toggleCollectionSet,
  } = model
  const neediest = analysis.curvePending ? null : neediestTarget(analysis.counts, deckTargets)
  const undecidedCount = scoredBatch.filter(({ card }) => !decisions[card.name]).length
  const [advancingBatch, setAdvancingBatch] = useState(false)
  const [batchRevealState, setBatchRevealState] = useState<BatchRevealState>('idle')
  const preparingBatch =
    advancingBatch ||
    Boolean(model.fetchBoundary) ||
    recommendationState === 'loading' ||
    batchRevealState === 'preparing'
  const batchBusy = preparingBatch || batchRevealState === 'flipping'
  const showBatchControls =
    (queue.length > 0 || deferredCards.length > 0 || batchBusy) && recommendationState !== 'error'
  const rebuildingThemes = pendingSubThemes.filter(
    (name) => name === theme || activeSubThemes.includes(name),
  )
  // Before any decision every card is undecided, so the return note would read as a warning.
  const undecidedNote = showBatchControls &&
    undecidedCount > 0 &&
    undecidedCount < scoredBatch.length && (
      <span className="batch-undecided">
        {undecidedCount} {undecidedCount === 1 ? 'card' : 'cards'} left undecided may come back
        later
      </span>
    )
  const nextBatchLabel = batchBusy
    ? preparingBatch
      ? 'Preparing recommendations...'
      : 'Revealing recommendations...'
    : 'Next recommendations'
  const advanceBatch = async () => {
    if (batchBusy) return
    setAdvancingBatch(true)
    try {
      await nextBatch()
    } finally {
      setAdvancingBatch(false)
    }
  }
  const batchHeading = useRef<HTMLHeadingElement>(null)
  const landFillTrigger = useRef<HTMLButtonElement>(null)
  const inPlayStyleStep = Boolean(model.playStyleStep)
  const wasInPlayStyleStep = useRef(inPlayStyleStep)
  // "+ Creature type" narrows the theme search to creature types until the picker reopens.
  const [creatureTypesOnly, setCreatureTypesOnly] = useState(false)
  const subThemeInput = useRef<HTMLInputElement>(null)
  useEffect(() => {
    // Leaving the play-style step unmounts the focused button; land on the next heading instead.
    if (wasInPlayStyleStep.current && !inPlayStyleStep)
      batchHeading.current?.focus({ preventScroll: true })
    wasInPlayStyleStep.current = inPlayStyleStep
  }, [inPlayStyleStep])
  // Any-colour sources (Command Tower, Fellwar Stone) cannot make off-identity mana.
  const manaSymbols = manaGuidanceSymbols(commanderDetails?.colours ?? [...manaColours])
  const [landLow, landHigh] = analysis.landRange
  const suggestedLands = analysis.landGuidance.centre
  const targetActions = deckTargetActions({
    awaitingPlayStyle: Boolean(model.awaitingPlayStyle),
    deck,
    commanderCount: commanderNames(commander).length,
  })
  const reviewFilterNames = new Set(deckReviewFilter?.cardNames ?? [])
  const activeHighlightLabel =
    deckReviewFilter?.label ??
    (highlightedManaValue === null
      ? null
      : `mana value ${highlightedManaValue === 7 ? '7 or more' : highlightedManaValue}`)
  const highlightedCardCount = deckReviewFilter
    ? deck.filter((card) => reviewFilterNames.has(card.name)).length
    : highlightedManaValue === null
      ? 0
      : deck.filter((card) => curveBucket(card) === highlightedManaValue).length
  const focusedRoleName = focusedRole
    ? targetLabels[focusedRole].toLowerCase().replace(/s$/, '')
    : ''
  const hasReturningFocusedCards = hasWaitingFocusedRecommendations(
    deferredCards,
    focusedRole,
    batchNumber,
    rolesForCard,
  )
  const toSideboard = addsToSideboard(model)
  const recommendationBoard = toSideboard ? sideboard : deck
  const setAside = setAsideCards(model)
  const [showSetAside, setShowSetAside] = useState(false)
  const setAsideButton = (className: string) =>
    setAside.count > 0 && (
      <button
        className={className}
        type="button"
        aria-haspopup="dialog"
        onClick={() => setShowSetAside(true)}
      >
        Later & ignored ({setAside.count})
      </button>
    )
  const undoStatusLine = (
    <UndoStatusLine
      status={bulkAddStatus(model.bulkAdd, { deck, sideboard })}
      decision={decisionUndoStatus(model.lastDecision, model)}
      onUndo={model.undoBulkAdd}
      onUndoDecision={() => {
        model.undoDecision()
        // The Undo button leaves the status line; land on the batch it restored.
        batchHeading.current?.focus({ preventScroll: true })
      }}
      onOpenCard={model.openCardReference}
      onReview={() => {
        setDeckDoctorError('')
        openModal('review')
      }}
    />
  )
  const zoneToggle = model.deckFormat !== 'brawl' && (
    <AddZoneToggle zone={toSideboard ? 'sideboard' : 'deck'} onChange={model.chooseAddZone} />
  )
  const unrepresentedBasicNames = legalBasicNames.filter(
    (name) => !groupedBasics.some((group) => group.name === name),
  )
  function openHighlightedDeckSections() {
    openSectionsWithHighlights(document.querySelectorAll<HTMLDetailsElement>('.deck-group-details'))
  }

  async function clearRoleFocus(role: TargetKey) {
    await chooseRoleFocus(null)
    const target = document.getElementById(`deck-target-${role}`)
    if (target) target.focus()
    else batchHeading.current?.focus()
  }

  useEffect(() => {
    if (activeModal || !activeHighlightLabel) return
    document
      .getElementById('deck-list-title')
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [activeHighlightLabel, activeModal])

  useEffect(() => {
    // A current-data refresh can populate mana values without changing the selected filter.
    if (activeHighlightLabel) openHighlightedDeckSections()
  }, [activeHighlightLabel, deck])

  return (
    <main className={`${darkMode ? 'dark ' : ''}${commanderStyling ? 'commander-themed' : ''}`}>
      {commanderStyling && commanderDetails?.art.length ? (
        <div className="commander-backdrop" aria-hidden="true">
          {commanderDetails.art.map((image) => (
            <span style={{ backgroundImage: `url(${image})` }} key={image} />
          ))}
        </div>
      ) : null}
      {appHeader}
      {savedDecksModal}
      {importModal}
      {exportModal}
      {recommendationSettingsModal}
      <section className="intro commander-header">
        <CommanderCardArt
          commander={commander}
          commanderDetails={commanderDetails}
          loadingArt={loadingArt}
          openCommanderCard={openCommanderCard}
          cycleCommanderPrinting={cycleCommanderPrinting}
        />
        <CommanderSummary
          commander={commander}
          colours={commanderDetails?.colours ?? null}
          onOpenCommander={() => openCommanderCard(0)}
          changeCommander={changeCommander}
        />
        <div className="recommendation-setup" data-batch-number={batchNumber}>
          <div className="section-title">
            <div>
              <p className="eyebrow">{model.playStyleStep ? 'Setup' : 'Next pick'}</p>
              <h2 id="recommendation-batch-title" ref={batchHeading} tabIndex={-1}>
                {model.playStyleStep
                  ? 'Choose a play style'
                  : recommendationState === 'loading'
                    ? 'Finding cards…'
                    : 'Add to your deck'}
              </h2>
            </div>
          </div>
          {focusedRole && (
            <div className="builder-set-chips role-focus" role="status">
              <button
                type="button"
                onClick={() => void clearRoleFocus(focusedRole)}
                disabled={recommendationState !== 'idle'}
                aria-label={`Clear ${targetLabels[focusedRole]} focus`}
              >
                Focusing on {targetLabels[focusedRole]} <span aria-hidden="true">×</span>
              </button>
            </div>
          )}
          <div className="recommendation-settings-summary">
            <button
              type="button"
              className="export"
              data-guide="settings"
              onClick={() => openModal('recommendation-settings')}
            >
              Recommendation settings
            </button>
            <p title={recommendationSettingsSummary}>{recommendationSettingsSummary}</p>
            {collectionMode !== 'none' && collectionSets.length > 0 && (
              <div className="builder-set-chips">
                <span>{collectionMode === 'only' ? 'Only sets:' : 'Preferring sets:'}</span>
                {collectionSets.map((code) => (
                  <button
                    type="button"
                    key={code}
                    onClick={() => toggleCollectionSet(code)}
                    aria-label={`Stop building from ${collectionSetLabel(code)}`}
                    title={`Stop building from ${collectionSetLabel(code)}`}
                  >
                    {collectionSetLabel(code)} <span aria-hidden="true">×</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>
      {showSetAside && (
        <SetAsideDialog
          cards={setAside}
          addBlocked={(card) =>
            recommendationDataError(
              card,
              recommendationBoard,
              commanderDetails?.colours ?? [],
              model.excludeGameChangers,
              model.powerTarget,
              model.deck,
              model.comboLinks,
              model.deckFormat,
            )
          }
          toSideboard={toSideboard}
          zoneToggle={zoneToggle}
          onAction={model.setAside}
          onOpenCard={model.openCardReference}
          onClose={() => setShowSetAside(false)}
        />
      )}
      {showCollectionBrowser && (
        <CollectionBrowserDialog
          deckFormat={model.deckFormat}
          cards={collectionBrowserCards}
          error={collectionBrowserError}
          state={collectionBrowserState}
          poolSize={collectionPoolSize}
          filteredCards={filteredCollectionCards}
          type={collectionBrowserType}
          mana={collectionBrowserMana}
          setType={setCollectionBrowserType}
          setMana={setCollectionBrowserMana}
          deck={deck}
          sideboard={sideboard}
          commanderDetails={commanderDetails}
          onClose={() => setShowCollectionBrowser(false)}
          onOpenCard={openCollectionCard}
          onAddCard={addCollectionCard}
          toSideboard={toSideboard}
          zoneToggle={zoneToggle}
        />
      )}
      {showBasicLands && (
        <BasicLandDialog
          basicLandState={basicLandState}
          basicLandError={basicLandError}
          legalBasicNames={legalBasicNames}
          commanderSet={deck[0]?.set ?? ''}
          landGap={landGap}
          calculatedLandTarget={calculatedLandTarget}
          landPlan={landPlan}
          planBasics={landPlanBasics}
          cardSearchButton={cardSearchButton}
          opener={landFillTrigger}
          onClose={closeModal}
          onAddBasicLands={(lands, nonbasics) => void addBasicLands(lands, nonbasics)}
          onLoadBasicLandPrintings={loadBasicLandPrintings}
          onLoadDefaultBasicLand={loadDefaultBasicLand}
          onLoadBasicsFromSet={loadBasicsFromSet}
          onOpenCard={openGuidanceCard}
          onOpenBasicLand={model.openCardReference}
        />
      )}
      {/* After Choose lands, so details opened from it render above it (#645). */}
      {deckCardModal}
      <div className="workspace">
        <section className="recommendations">
          {/* Narrow screens stack the deck panel far below the batch, so keep its essentials in view. */}
          <p className="narrow-deck-bar">
            {deck.length}/100 cards
            {neediest &&
              ` · ${targetLabels[neediest]} ${analysis.counts[neediest]} of ${deckTargets[neediest]}`}
          </p>
          <p className="sr-only" aria-live="polite" aria-atomic="true">
            {batchAnnouncement}
          </p>
          {limitedRecommendations && recommendationState === 'idle' && (
            <div className="limited-mode">
              <span role="status">
                {collectionMode === 'only'
                  ? 'Collection-only recommendations use legal Scryfall cards.'
                  : 'Limited recommendations - EDHREC unavailable, using Scryfall popularity.'}
              </span>
              {collectionMode !== 'only' && (
                <button
                  type="button"
                  className="export"
                  disabled={edhrecRetryRemaining > 0}
                  onClick={() => void retryEdhrec()}
                >
                  {edhrecRetryRemaining > 0
                    ? `Retry EDHREC recommendations in ${edhrecRetryRemaining}s`
                    : 'Retry EDHREC recommendations'}
                </button>
              )}
            </div>
          )}
          <div className="recommendation-toolbar">
            <div className="subthemes" aria-label="Deck themes">
              {theme && (
                <button
                  type="button"
                  onClick={() => dispatchBuilder({ type: 'removeSubTheme', name: theme })}
                  title={`Remove ${theme} ${appTerms.theme.term.toLowerCase()}`}
                >
                  {theme} <span>×</span>
                </button>
              )}
              {activeSubThemes.map((name) => (
                <button
                  type="button"
                  onClick={() => dispatchBuilder({ type: 'removeSubTheme', name })}
                  title={`Remove ${name} ${appTerms.theme.term.toLowerCase()}`}
                  key={name}
                >
                  {name} <span>×</span>
                </button>
              ))}
              {inferredSubThemes.map((suggestion) => {
                const matches = deckCards.filter((card) => hasTag(card, suggestion)).length
                return (
                  <span
                    className="suggested-theme"
                    role="group"
                    aria-label={`${appTerms.suggestedTheme.term}: ${suggestion}`}
                    key={suggestion}
                  >
                    <span className="suggested-theme-text">
                      <span>
                        {appTerms.suggestedTheme.term}: <b>{suggestion}</b>
                      </span>
                      <small>
                        {matches} {matches === 1 ? 'card' : 'cards'} in your deck{' '}
                        {matches === 1 ? 'matches' : 'match'}
                      </small>
                    </span>
                    <span className="suggested-theme-actions">
                      <button
                        type="button"
                        onClick={() => chooseSubTheme(suggestion)}
                        aria-label={`Use ${suggestion} as a theme`}
                      >
                        Use
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          dispatchBuilder({
                            type: 'dismissSubTheme',
                            name: suggestion,
                            evidenceCount: matches,
                          })
                        }
                        aria-label={`Dismiss ${suggestion} suggestion`}
                      >
                        Dismiss
                      </button>
                    </span>
                  </span>
                )
              })}
              {activeSubThemes.length < 2 && (
                <button
                  className="add-subtheme"
                  type="button"
                  onClick={() => {
                    setCreatureTypesOnly(false)
                    setShowSubThemePicker((current) => !current)
                  }}
                >
                  {theme || activeSubThemes.length
                    ? `+ Add ${appTerms.extraTheme.term.toLowerCase()}`
                    : `+ Choose ${appTerms.theme.term.toLowerCase()}`}
                </button>
              )}
            </div>
            <div className="toolbar-actions">
              <button
                className="manual-card-button"
                ref={cardSearchButton}
                type="button"
                onClick={() => openModal('search')}
              >
                + Search & add cards
              </button>
              {showBatchControls && (
                <div className="batch-controls">
                  <button
                    className="nav-forward"
                    type="button"
                    disabled={batchBusy}
                    aria-busy={batchBusy}
                    onClick={() => void advanceBatch()}
                  >
                    <span>
                      <span className="batch-button-label">
                        <span className="batch-button-size" aria-hidden="true">
                          Next recommendations
                        </span>
                        <span>
                          {batchBusy
                            ? preparingBatch
                              ? 'Preparing...'
                              : 'Revealing...'
                            : nextBatchLabel}
                        </span>
                      </span>
                      {rebuildingThemes.length > 0 && (
                        <small className="batch-rebuild">
                          {' '}
                          rebuilding for {rebuildingThemes.join(' & ')}
                        </small>
                      )}
                    </span>
                  </button>
                  <span className="sr-only" role="status">
                    {batchBusy ? nextBatchLabel : ''}
                  </span>
                </div>
              )}
            </div>
          </div>
          {showSubThemePicker && (
            <div className="subtheme-picker">
              <input
                ref={subThemeInput}
                value={subThemeSearch}
                onChange={(event) => setSubThemeSearch(event.target.value)}
                placeholder={creatureTypesOnly ? 'Search creature types…' : 'Search themes…'}
                aria-label={creatureTypesOnly ? 'Search creature types' : 'Search themes'}
              />
              <div>
                {filteredSubThemes
                  .filter((name) => !creatureTypesOnly || creatureTypeForTheme(name))
                  .slice(0, 8)
                  .map((name) => (
                    <button type="button" key={name} onClick={() => chooseSubTheme(name)}>
                      {name}
                    </button>
                  ))}
                {!creatureTypesOnly && !subThemeSearch && (
                  <button
                    className="theme-placeholder"
                    type="button"
                    onClick={() => {
                      setCreatureTypesOnly(true)
                      subThemeInput.current?.focus()
                    }}
                  >
                    + Creature type
                  </button>
                )}
              </div>
            </div>
          )}
          {deck.length >= 100 && (
            <div className="completion sideboard-completion">
              <p className="eyebrow">
                {deck.length > 100
                  ? `Main deck over 100 (${deck.length})`
                  : model.deckComplete
                    ? 'Main deck complete'
                    : 'Main deck needs validation'}
              </p>
              {model.deckFormat === 'brawl' ? (
                <h2>Arena Brawl · 100 cards</h2>
              ) : (
                <>
                  <h2>{toSideboard ? 'Build your sideboard' : 'Adding to the main deck'}</h2>
                  <p>Move any card between main deck and sideboard from its details.</p>
                </>
              )}
            </div>
          )}
          {model.playStyleStep ? (
            model.playStyleStep
          ) : recommendationState === 'loading' ? (
            <div className="recommendation-loading" role="status" aria-live="polite">
              <span className="loading-orb" aria-hidden="true" />
              <div>
                <p className="eyebrow">{recommendationLoadingTitle}</p>
                <h3>
                  {recommendationLoadingStep === 'commander'
                    ? 'Checking commander details…'
                    : 'Finding cards that work together…'}
                </h3>
                <ol>
                  <li className={recommendationLoadingStep === 'commander' ? 'active' : 'done'}>
                    Commander
                  </li>
                  <li className={recommendationLoadingStep === 'recommendations' ? 'active' : ''}>
                    Recommendations
                  </li>
                </ol>
              </div>
            </div>
          ) : recommendationState === 'error' ? (
            <div className="empty" role="alert">
              <h3>Suggestions unavailable</h3>
              <p className="form-error">
                {collectionError || 'Scryfall is busy. Try this commander again shortly.'}
              </p>
              <button
                className="primary"
                type="button"
                onClick={() =>
                  void (model.awaitingPlayStyle
                    ? model.chooseCommander(commander, model.deckFormat)
                    : start(commander, true))
                }
              >
                Retry
              </button>
            </div>
          ) : scoredBatch.length ? (
            <>
              <BulkActions
                zoneToggle={zoneToggle}
                addableCount={
                  scoredBatch.filter(
                    ({ card }) =>
                      !decisions[card.name] &&
                      !recommendationDataError(
                        card,
                        recommendationBoard,
                        commanderDetails?.colours ?? [],
                        model.excludeGameChangers,
                        model.powerTarget,
                        model.deck,
                        model.comboLinks,
                        model.deckFormat,
                      ),
                  ).length
                }
                openSlots={Math.max(0, 100 - deck.length)}
                busy={batchBusy}
                blockedReason={
                  analysis.curvePending
                    ? 'Card data is still being checked. Try again in a moment.'
                    : model.recommendationOptionsChanged
                      ? 'Show the next recommendations to apply your new settings first.'
                      : ''
                }
                note={undecidedNote}
                setAside={setAsideButton('compact-action')}
                statusLine={undoStatusLine}
                onAddAll={model.addAllInBatch}
                onBuild={model.buildStartingDeck}
              />
              <RecommendationBatch
                batchNumber={batchNumber}
                onRevealStateChange={setBatchRevealState}
                batchKey={JSON.stringify([batchNumber, scoredBatch.map(({ card }) => card.name)])}
                className={`card-grid connector-glow juicy-fan ${cardEffects ? '' : 'static-fan'}`}
                onMouseMove={cardEffects ? fanCards : undefined}
                onMouseLeave={cardEffects ? resetFan : undefined}
              >
                {/* eslint-disable-next-line max-lines-per-function -- The offer card remains inline; extracting its established markup has no useful seam. */}
                {scoredBatch.map(({ card, score }, index) => {
                  const explanation = explainRecommendation(card)
                  const reason = recommendationReason(
                    card,
                    explanation,
                    [...deck, ...sideboard],
                    model.openCardReference,
                  )
                  const priceCap = suggestedPriceCap(card)
                  const blocked = recommendationDataError(
                    card,
                    recommendationBoard,
                    commanderDetails?.colours ?? [],
                    model.excludeGameChangers,
                    model.powerTarget,
                    model.deck,
                    model.comboLinks,
                    model.deckFormat,
                  )
                  return (
                    <article
                      className={`card-offer ${decisions[card.name] ?? ''} ${pairCards.includes(card) ? `synergy-pair synergy-${pairCards.indexOf(card) + 1}` : ''}`}
                      style={
                        {
                          '--fan-position': index - (scoredBatch.length - 1) / 2,
                          '--fan-drop': `${Math.abs(index - (scoredBatch.length - 1) / 2) * 7}px`,
                        } as CSSProperties
                      }
                      onClick={(event) => clickCardImage(event, card)}
                      key={card.name}
                    >
                      {decisions[card.name] === 'add' && (
                        <span className="decision-badge">
                          {sideboard.some((item) => item.name === card.name)
                            ? 'Added to sideboard'
                            : 'Added to deck'}
                        </span>
                      )}
                      <div className="offer-heading">
                        <p className="suggestion-type">{reason.label}</p>
                        <OwnedBadge owned={model.ownedCards} name={card.name} />
                      </div>
                      <div className="offered-image">
                        <FinishedCardImage
                          image={card.image}
                          backImage={card.backImage}
                          alt={`${card.name} card`}
                          cardName={card.name}
                          finish={card.finish}
                          foilType={card.foilType}
                          set={card.set}
                          collectorNumber={card.collectorNumber}
                          hasSynergyGlow={pairCards.includes(card)}
                          className="card-face-image"
                          showFlipButton
                          printing={{
                            count: card.printings?.length ?? 0,
                            index: card.printing ?? 0,
                            loading: Boolean(loadingArt),
                            name: card.name,
                            onClick: () => void cyclePrinting(card),
                          }}
                        />
                        {pairCards.includes(card) && synergyPair && (
                          <span className="synergy-info">
                            <button type="button" aria-describedby={`synergy-${card.name}`}>
                              ⓘ Synergy
                            </button>
                            <span
                              className="action-help synergy-popover"
                              id={`synergy-${card.name}`}
                              role="tooltip"
                            >
                              <strong>
                                {card.name} + {pairCards.find((item) => item !== card)?.name}
                              </strong>
                              <span>{synergyPair.explanation}.</span>
                            </span>
                          </span>
                        )}
                        <ArtLoading active={loadingArt === card.name} />
                      </div>
                      <div className="card-copy">
                        <h3>
                          <CardReference
                            card={card}
                            onOpen={() =>
                              model.openCardReference(
                                limitedRecommendations || card.collectionMatch
                                  ? { ...card, source: 'scryfall' }
                                  : card,
                              )
                            }
                          />
                        </h3>
                        <p className="offer-reason">
                          {typeof reason.sentence === 'string' ? (
                            <OracleText text={reason.sentence} />
                          ) : (
                            reason.sentence
                          )}
                        </p>
                        {explanation.generic && (
                          <>
                            <GenericPickNote />
                            <ThemeAlternativeNote
                              alternative={themeAlternative(card)}
                              toSideboard={toSideboard}
                              onOpenCard={model.openCardReference}
                              onAdd={({ card: alternative, source }) =>
                                model.addThemeAlternative(alternative, source)
                              }
                            />
                          </>
                        )}
                        <ComboOfferNote
                          card={card.name}
                          combos={model.offerCombos(card)}
                          deck={deck}
                          powerTarget={model.powerTarget}
                          openCard={model.openCardReference}
                        />
                        {card.price && (
                          <p className="offer-price">
                            <CardPriceLink card={card} />
                          </p>
                        )}
                        {/* Without art the tile is the only place the rules text is readable at a glance. */}
                        {!card.image && (
                          <p className="offer-rules">
                            <OracleText text={card.detail} />
                          </p>
                        )}
                      </div>
                      <div
                        data-guide={index === 0 ? 'decisions' : undefined}
                        className={`actions ${toSideboard ? 'sideboard-actions' : ''}`}
                      >
                        <DecisionButtons
                          card={card}
                          decision={decisions[card.name]}
                          blocked={Boolean(blocked)}
                          toSideboard={toSideboard}
                          decide={decide}
                        />
                        <span
                          data-guide={index === 0 ? 'more-like-this' : undefined}
                          className="similar-wrap"
                        >
                          <button
                            className={`similar ${liked.includes(card.name) ? 'selected' : ''}`}
                            type="button"
                            disabled={decisions[card.name] === 'ignore'}
                            aria-pressed={liked.includes(card.name)}
                            onClick={() => dispatchBuilder({ type: 'like', name: card.name })}
                            aria-describedby={`similar-${card.name}`}
                          >
                            <svg viewBox="0 0 24 24" aria-hidden="true">
                              <path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8l1.1 1.1L12 21l7.8-7.5 1.1-1.1a5.5 5.5 0 0 0-.1-7.8Z" />
                            </svg>
                            More like this
                          </button>
                          <span
                            className="action-help end"
                            id={`similar-${card.name}`}
                            role="tooltip"
                          >
                            Prioritise similar cards in future recommendations.
                          </span>
                        </span>
                      </div>
                      {decisions[card.name] === 'ignore' && (
                        <div className="ignore-feedback">
                          <div
                            className="builder-set-chips ignore-reasons"
                            role="group"
                            aria-label={`Optional ignore reason for ${card.name}`}
                          >
                            <span>Optional reason:</span>
                            {quickIgnoreReasons.map((reason) => (
                              <button
                                type="button"
                                key={reason}
                                aria-pressed={ignoreReasons[card.name] === reason}
                                onClick={() =>
                                  dispatchBuilder({
                                    type: 'ignoreReason',
                                    name: card.name,
                                    reason: ignoreReasons[card.name] === reason ? null : reason,
                                  })
                                }
                              >
                                {reason}
                              </button>
                            ))}
                          </div>
                          {ignoreReasons[card.name] === 'Too expensive' &&
                            (priceCap === null ? (
                              <p className="settings-help">
                                No price available. Set a limit in Recommendation settings.
                              </p>
                            ) : (
                              <button
                                type="button"
                                className="export"
                                onClick={() => {
                                  chooseMaxPrice(priceCap)
                                  batchHeading.current?.focus()
                                }}
                              >
                                Hide cards over ${priceCap}
                              </button>
                            ))}
                        </div>
                      )}
                      <ScoreBreakdown
                        score={score}
                        showPopularityPenalty={recommendationStyle === 'thematic'}
                        showCollection={
                          (collectionMode !== 'none' && collectionSets.length > 0) ||
                          activeOwnershipMode(model.ownershipMode, model.ownedCards) !== 'ignore'
                        }
                        showTheme={Boolean(theme)}
                        showSubThemes={activeSubThemes.length > 0}
                        showCombo={openPower(model.powerTarget)}
                      />
                      {commanderPromotionInfo(
                        card,
                        deck,
                        commanderDetails?.colours ?? [],
                        model.deckFormat,
                      )?.canPromote && (
                        <CommanderPromotion
                          info={commanderPromotionInfo(
                            card,
                            deck,
                            commanderDetails?.colours ?? [],
                            model.deckFormat,
                          )!}
                          onPromote={() => void promoteToCommander(card)}
                          onOpenCard={model.openCardReference}
                        />
                      )}
                    </article>
                  )
                })}
              </RecommendationBatch>
            </>
          ) : (
            <div className="empty">
              <h3>
                {focusedRole
                  ? `No more ${focusedRoleName} suggestions right now`
                  : deferredCards.length
                    ? 'Suggestions resting'
                    : 'No more suggestions'}
              </h3>
              <p>
                {focusedRole
                  ? hasReturningFocusedCards
                    ? 'Advance recommendations to see returning cards, or clear focus to see other roles.'
                    : 'Clear focus to see other roles.'
                  : deferredCards.length
                    ? 'Advance recommendations to keep their waiting period, then bring them back.'
                    : maxPrice !== null
                      ? 'Raise or clear your price limit in Recommendation settings.'
                      : 'Review your deck or choose another commander.'}
              </p>
              {setAsideButton('export')}
              {/* Advancing the last batch must not strand the undo for its last decision. */}
              {undoStatusLine}
              {focusedRole && (
                <button
                  type="button"
                  className="export"
                  onClick={() => void clearRoleFocus(focusedRole)}
                  disabled={recommendationState !== 'idle'}
                >
                  Clear focus
                </button>
              )}
            </div>
          )}
          {recommendationState === 'idle' && !model.playStyleStep && (
            <FavouriteHolds
              holds={model.favouriteHolds}
              commander={model.favouriteHoldCommander}
              facts={model.favouriteHoldFacts}
              ownedCards={model.ownedCards}
              onOpen={openGuidanceCard}
            />
          )}
          {healthSuggestions.length > 0 && (
            <HealthLane
              cards={healthSuggestions}
              missingRoles={missingHealthRoles}
              ownedCards={model.ownedCards}
              onOpen={openGuidanceCard}
              onAdd={addRecommendationCard}
            />
          )}
        </section>
        <aside className="analysis-panel">
          <section className="deck-analysis" aria-labelledby="analysis-title">
            <div className="deck-analysis-heading">
              <h3 id="analysis-title">Deck overview</h3>
              <div className="deck-analysis-actions">
                {deckDoctorHistory.length > 0 && (
                  <button
                    className="export"
                    type="button"
                    onClick={() => openModal('doctor-history')}
                  >
                    Change history ({deckDoctorHistory.length})
                  </button>
                )}
                <button
                  data-guide="review"
                  className={deck.length >= 90 ? 'primary' : 'export'}
                  type="button"
                  onClick={() => {
                    setDeckDoctorError('')
                    openModal('review')
                  }}
                >
                  Deck review
                </button>
              </div>
            </div>
            <p className="sr-only" aria-live="polite">
              {activeHighlightLabel
                ? `${highlightedCardCount} card${highlightedCardCount === 1 ? '' : 's'} highlighted for ${activeHighlightLabel}. Other cards are dimmed.`
                : 'Deck highlight filter cleared.'}
            </p>
            <ManaCurve
              analysis={analysis}
              commanders={deck.slice(0, commanderNames(commander).length)}
              selected={highlightedManaValue}
              onSelect={(manaValue) => {
                setDeckReviewFilter(null)
                setHighlightedManaValue((current) => (current === manaValue ? null : manaValue))
              }}
            />
            <div className="mana-balance">
              <h4>Colour balance</h4>
              {(
                [
                  ['Cost symbols', analysis.required, 'No cost symbols yet'],
                  ['Sources', analysis.produced, 'No mana sources yet'],
                ] as const
              ).map(([label, values, empty]) => (
                <div className="mana-balance-row" key={label}>
                  <span>{label}</span>
                  {manaSymbols.some((colour) => values[colour] > 0) ? (
                    <div className="colour-bar">
                      {manaSymbols
                        .filter((colour) => values[colour] > 0)
                        .map((colour) => (
                          <span
                            className={`colour-segment colour-${colour.toLowerCase()}`}
                            style={{ flexGrow: values[colour] }}
                            title={`${manaGuidanceName(colour)}: ${values[colour]} ${label.toLowerCase()}`}
                            key={colour}
                          >
                            <ManaSymbols symbols={[colour]} decorative />
                            <b>
                              <span className="sr-only">{manaGuidanceName(colour)}: </span>
                              {values[colour]}
                            </b>
                          </span>
                        ))}
                    </div>
                  ) : (
                    // An empty row is normal early on, so it reads as a note, not a gap (#508).
                    <span className="colour-bar-note">{empty}</span>
                  )}
                </div>
              ))}
            </div>
            <LandDropContext deck={deck} commanderCount={commanderNames(commander).length} />
            <div className="target-heading">
              <h4>Deck targets</h4>
            </div>
            {!analysis.curvePending && targetActions.landGuidance && (
              <details className="land-guidance">
                <summary className="land-fill-later">
                  <span>
                    Rough land heuristic: {landLow}–{landHigh} lands (not a probability).
                  </span>
                  {(deckTargets.lands < landLow || deckTargets.lands > landHigh) && (
                    <button
                      type="button"
                      className="compact-action"
                      onClick={(event) => {
                        event.preventDefault() // inside <summary>: apply without toggling
                        dispatchBuilder({ type: 'targets', targets: { lands: suggestedLands } })
                      }}
                    >
                      Use {suggestedLands}
                    </button>
                  )}
                </summary>
                <ul>
                  <li>Starts from {analysis.landGuidance.baseline} lands.</li>
                  {analysis.landGuidance.reasons.map((reason) => (
                    <li key={reason.label}>
                      {reason.label}: {reason.lands > 0 ? '+' : ''}
                      {reason.lands} lands
                    </li>
                  ))}
                </ul>
                <p>
                  From {analysis.landGuidance.spellCount} nonland spells; the range narrows as the
                  deck fills. Ignores fixing, cost reducers, land-based strategies and spell/land
                  cards, so treat it as a starting point.
                </p>
              </details>
            )}
            {analysis.curvePending ? (
              <p className="land-fill-later" aria-busy="true">
                <span>Land fill waits for card data.</span>
              </p>
            ) : (
              <>
                {!targetActions.landGuidance && (
                  <p className="land-fill-later">
                    <span>{landGuidanceLaterNote(targetActions.spellCount)}</span>
                  </p>
                )}
                {basicLands.length > 0 &&
                  (showLandFill ? (
                    <button
                      ref={landFillTrigger}
                      className="basic-land-button"
                      type="button"
                      onClick={() => {
                        setBasicLandState('idle')
                        openModal('basics')
                      }}
                    >
                      <span>Fill to land target</span>
                      <b>
                        {landGap} land{landGap === 1 ? '' : 's'} left
                      </b>
                    </button>
                  ) : (
                    targetActions.landGuidance && (
                      <p className="land-fill-later">
                        <span>Fill lands once most spells are in.</span>
                        <button
                          type="button"
                          className="compact-action"
                          ref={landFillTrigger}
                          onClick={() => {
                            setBasicLandState('idle')
                            openModal('basics')
                          }}
                        >
                          Fill now
                        </button>
                      </p>
                    )
                  ))}
              </>
            )}
            <div
              data-guide="targets"
              className={`deck-targets${analysis.curvePending ? ' curve-pending' : ''}`}
              aria-busy={analysis.curvePending}
            >
              {targetKeys.map((key) => {
                const progress = `${analysis.curvePending ? 0 : Math.min(100, (analysis.counts[key] / Math.max(1, deckTargets[key])) * 100)}%`
                return (
                  <div className="bar-label deck-target-row" key={key}>
                    {!targetActions.roleFocus ? (
                      // The play-style step has no batch to focus yet, so the row only shows progress.
                      <span className="deck-target-static">
                        <span>{targetLabels[key]}</span>
                        <span className="ratio-bar">
                          <i style={{ width: progress }} />
                        </span>
                      </span>
                    ) : analysis.curvePending || analysis.counts[key] < deckTargets[key] ? (
                      <button
                        type="button"
                        id={`deck-target-${key}`}
                        className="deck-target-focus"
                        aria-label={`Focus recommendations on ${targetLabels[key]}: ${analysis.curvePending ? 'checking' : analysis.counts[key]} of ${deckTargets[key]}`}
                        aria-pressed={focusedRole === key}
                        disabled={recommendationState !== 'idle' || analysis.curvePending}
                        onClick={() => void chooseRoleFocus(key)}
                      >
                        <span>{targetLabels[key]}</span>
                        <span className="ratio-bar">
                          <i style={{ width: progress }} />
                        </span>
                      </button>
                    ) : (
                      <span className="deck-target-met">
                        <span>{targetLabels[key]}</span>
                        <span className="ratio-bar">
                          <i style={{ width: '100%' }} />
                        </span>
                      </span>
                    )}
                    <TargetCount
                      label={targetLabels[key]}
                      count={analysis.counts[key]}
                      target={deckTargets[key]}
                      pending={analysis.curvePending}
                      onTarget={(target) =>
                        dispatchBuilder({ type: 'targets', targets: { [key]: target } })
                      }
                    />
                  </div>
                )
              })}
              {theme && (
                <ThemeTargetRow
                  theme={theme}
                  cards={deckCards}
                  target={model.themeTarget}
                  pending={analysis.curvePending}
                  onTarget={(target) =>
                    dispatchBuilder({ type: 'data', changes: { themeTarget: target } })
                  }
                />
              )}
            </div>
            {displayedTypeCounts.some(([, count]) => count > 0) && (
              <>
                <h4>Card type distribution</h4>
                <div className="type-counts">
                  {displayedTypeCounts
                    .filter(([, count]) => count > 0)
                    .map(([type, count]) => (
                      <span key={type}>
                        <span className="bar-label">
                          <span>{type}</span>
                          <span className="ratio-bar">
                            <i style={{ width: `${(count / maxTypeCount) * 100}%` }} />
                          </span>
                          <b>{count}</b>
                        </span>
                      </span>
                    ))}
                </div>
              </>
            )}
            {!analysis.curvePending && guidance.length > 0 && (
              <div className="deck-guidance" aria-live="polite">
                {guidance.map((item) => (
                  <p className={item.strong ? 'strong' : ''} key={item.key}>
                    {item.text}
                  </p>
                ))}
              </div>
            )}
          </section>
        </aside>
        <section className="deck-board" aria-labelledby="deck-list-title">
          <div className="deck-board-heading">
            <div>
              <p className="eyebrow">
                {model.deckFormat === 'brawl' ? 'Arena Brawl' : 'Your deck'}
              </p>
              <h2 id="deck-list-title">
                {deck.length} card{deck.length === 1 ? '' : 's'}
              </h2>
              <DeckPrice deck={deck} sideboard={sideboard} />
            </div>
            <div>
              <div className="add-zone-toggle" role="group" aria-label="Deck board view">
                {(['List', 'Tiles'] as const).map((view) => (
                  <button
                    key={view}
                    type="button"
                    aria-pressed={deckTiles === (view === 'Tiles')}
                    onClick={() => setDeckTiles(view === 'Tiles')}
                  >
                    {view}
                  </button>
                ))}
              </div>
              <span>
                {deck.length}/100 cards
                {deck.length === 100 && !model.deckComplete ? ' · Needs validation' : ''}
              </span>
            </div>
          </div>
          {activeHighlightLabel && (
            <div className="deck-review-filter-status" role="status">
              <span>
                {highlightedCardCount} card{highlightedCardCount === 1 ? '' : 's'} highlighted for{' '}
                {activeHighlightLabel}; other cards are dimmed.
              </span>
              <button
                className="export"
                type="button"
                onClick={() => {
                  setDeckReviewFilter(null)
                  setHighlightedManaValue(null)
                }}
              >
                Clear highlight
              </button>
            </div>
          )}
          <div className="meter">
            <span style={{ width: `${deck.length}%` }} />
          </div>
          <DeckBoardLayout
            tiles={deckTiles}
            busy={analysis.curvePending}
            groups={[
              // eslint-disable-next-line max-lines-per-function -- Section markup stays with its grouping; nested renderers remain checked.
              ...deckGroups.map(({ section, cards, count }): DeckBoardGroup => {
                const heading = (
                  <h3>
                    {analysis.curvePending && section === 'Other'
                      ? 'Checking card types…'
                      : section}
                    <span>{count}</span>
                  </h3>
                )
                const cardList = (
                  <ol>
                    {cards.map(({ card, index }) => {
                      const curveValue = curveBucket(card)
                      const highlighted =
                        (!deckReviewFilter || reviewFilterNames.has(card.name)) &&
                        (highlightedManaValue === null || highlightedManaValue === curveValue)
                      return (
                        <li
                          data-highlighted={highlighted || undefined}
                          className={highlighted ? '' : 'deck-highlight-dimmed'}
                          key={`${card.name}-${index}`}
                        >
                          {activeHighlightLabel && highlighted && (
                            <span className="sr-only">Matches active deck highlight filter. </span>
                          )}
                          {deckEntry(
                            card,
                            { board: 'deck', index },
                            <span className="deck-card-reference">
                              {(card.printing ?? 0) > 0 && (
                                <span
                                  className="alternate-printing"
                                  role="img"
                                  title="Alternate printing selected"
                                  aria-label="Alternate printing selected"
                                />
                              )}
                              <CardReference
                                card={card}
                                className={`deck-card-name ${card.finish === 'foil' ? 'foil-card-name' : card.finish === 'etched' ? 'etched-card-name' : ''}`}
                                onOpen={() => openDeckCard(card, { board: 'deck', index })}
                                thumbnail={!deckTiles}
                              />
                            </span>,
                            <span className="deck-mana">
                              {card.typeLine.includes('Land') && card.producedMana.length ? (
                                <ManaSymbols symbols={card.producedMana} />
                              ) : (
                                <OracleText text={card.manaCost} />
                              )}
                              {finishLabel(card) && (
                                <small className="finish-label">{finishLabel(card)}</small>
                              )}
                            </span>,
                            index >= commanderNames(commander).length && (
                              <>
                                <button
                                  className={`danger deck-remove ${pendingRemoval === index ? 'confirm' : ''}`}
                                  type="button"
                                  onClick={() =>
                                    pendingRemoval === index
                                      ? removeDeckCard(index)
                                      : setPendingRemoval(index)
                                  }
                                  aria-label={
                                    pendingRemoval === index
                                      ? `Confirm removal of ${card.name}`
                                      : `Remove ${card.name}`
                                  }
                                >
                                  {pendingRemoval === index ? '✓' : '×'}
                                </button>
                                {pendingRemoval === index && (
                                  <span className="action-help end remove-confirm" role="tooltip">
                                    Click again to confirm removal
                                  </span>
                                )}
                              </>
                            ),
                          )}
                        </li>
                      )
                    })}
                    {section === 'Lands' && (
                      <>
                        {groupedBasics.map(({ name, cards: basics }) => {
                          const { card, index } = basics[0]
                          const labels = new Set<string>()
                          for (const { card: basic } of basics) {
                            const label = finishLabel(basic)
                            if (label) labels.add(label)
                          }
                          return (
                            <li className="basic-land-row" key={name}>
                              {deckEntry(
                                card,
                                { board: 'deck', index },
                                <span className="deck-card-reference">
                                  <CardReference
                                    card={card}
                                    className="deck-card-name"
                                    onOpen={() => openDeckCard(card, { board: 'deck', index })}
                                    thumbnail={!deckTiles}
                                  />
                                </span>,
                                <span className="deck-mana">
                                  <span className="card-quantity">×{basics.length}</span>
                                  <ManaSymbols symbols={card.producedMana} />
                                  {labels.size > 0 && (
                                    <small className="finish-label">
                                      {[...labels].join(' · ')}
                                    </small>
                                  )}
                                </span>,
                                <>
                                  <button
                                    className="deck-add"
                                    type="button"
                                    onClick={() => removeDeckCard(index)}
                                    aria-label={`Remove one ${card.name}`}
                                  >
                                    −
                                  </button>
                                  <button
                                    className="deck-add"
                                    type="button"
                                    onClick={() => void addOneBasic(card.name)}
                                    aria-label={`Add another ${card.name}`}
                                  >
                                    +
                                  </button>
                                </>,
                              )}
                            </li>
                          )
                        })}
                        {unrepresentedBasicNames.map((name) => (
                          <li className="basic-placeholder" key={name}>
                            <button
                              type="button"
                              disabled={deck.length >= 100}
                              onClick={() => void addOneBasic(name)}
                            >
                              <span>Add {name}</span>
                              <b>+</b>
                            </button>
                          </li>
                        ))}
                      </>
                    )}
                  </ol>
                )
                return {
                  key: section,
                  entries:
                    cards.length +
                    (section === 'Lands'
                      ? groupedBasics.length + unrepresentedBasicNames.length
                      : 0),
                  node: (
                    <section className="deck-group" key={section}>
                      {section === 'Commander' ? (
                        <>
                          {heading}
                          {cardList}
                        </>
                      ) : (
                        <details className="deck-group-details" open>
                          <summary>{heading}</summary>
                          {cardList}
                        </details>
                      )}
                    </section>
                  ),
                }
              }),
              ...(sideboard.length
                ? [
                    {
                      key: 'Sideboard',
                      entries: sideboard.length,
                      node: (
                        <section className="deck-group sideboard-column" key="Sideboard">
                          <details className="deck-group-details" open>
                            <summary>
                              <h3>
                                Sideboard<span>{sideboard.length}</span>
                              </h3>
                            </summary>
                            <ol>
                              {sideboard.map((card, index) => (
                                <li key={`${card.name}-${index}`}>
                                  {deckEntry(
                                    card,
                                    { board: 'sideboard', index },
                                    <span className="deck-card-reference">
                                      <CardReference
                                        card={card}
                                        className={`deck-card-name ${card.finish === 'foil' ? 'foil-card-name' : card.finish === 'etched' ? 'etched-card-name' : ''}`}
                                        onOpen={() =>
                                          openDeckCard(card, { board: 'sideboard', index })
                                        }
                                        thumbnail={!deckTiles}
                                      />
                                    </span>,
                                    <span className="deck-mana">
                                      <OracleText text={card.manaCost} />
                                      {finishLabel(card) && (
                                        <small className="finish-label">{finishLabel(card)}</small>
                                      )}
                                    </span>,
                                    <>
                                      <button
                                        className="compact-action"
                                        type="button"
                                        disabled={deck.length >= 100}
                                        onClick={() => moveSideboardCard(index)}
                                      >
                                        Move to deck
                                      </button>
                                      <button
                                        className="danger deck-remove"
                                        type="button"
                                        onClick={() => removeSideboardCard(index)}
                                        aria-label={`Remove ${card.name} from sideboard`}
                                      >
                                        ×
                                      </button>
                                    </>,
                                  )}
                                </li>
                              ))}
                            </ol>
                          </details>
                        </section>
                      ),
                    },
                  ]
                : []),
            ]}
          />
        </section>
        <FinishFilters />
      </div>
    </main>
  )
}

type Decision = 'add' | 'later' | 'ignore'

// Shows the clicked decision at once; the deck and recommendation re-render runs as a transition.
function DecisionButtons({
  card,
  decision,
  blocked,
  toSideboard,
  decide,
}: {
  card: Card
  decision: Decision | undefined
  blocked: boolean
  toSideboard: boolean
  decide: (card: Card, action: Decision) => void
}) {
  const [shown, setShown] = useOptimistic(decision)
  const choose = (action: Decision) =>
    startTransition(() => {
      setShown(shown === action ? undefined : action)
      decide(card, action)
    })
  return (
    <div>
      <button
        className="primary"
        type="button"
        aria-pressed={shown === 'add'}
        disabled={shown !== 'add' && blocked}
        onClick={() => choose('add')}
      >
        {toSideboard && shown !== 'add' ? 'Sideboard' : 'Add'}
      </button>
      <span className="action-help-wrap">
        <button
          type="button"
          aria-pressed={shown === 'later'}
          onClick={() => choose('later')}
          aria-describedby={`later-${card.name}`}
        >
          Later
        </button>
        <span className="action-help" id={`later-${card.name}`} role="tooltip">
          Skip for now. This card may return in a later batch.
        </span>
      </span>
      <span className="action-help-wrap">
        <button
          className="quiet"
          type="button"
          aria-pressed={shown === 'ignore'}
          onClick={() => choose('ignore')}
          aria-describedby={`ignore-${card.name}`}
        >
          Ignore
        </button>
        <span className="action-help" id={`ignore-${card.name}`} role="tooltip">
          Remove this card from all future recommendations.
        </span>
      </span>
    </div>
  )
}
