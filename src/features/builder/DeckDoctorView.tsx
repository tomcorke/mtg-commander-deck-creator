import { type DeckFormat } from '../../domain/deck-format.ts'
import { commanderTriggerLink } from '../../domain/commander-trigger-links.ts'
import { matchesCardFilter } from './deck-review-filter.ts'
import type { OpposingAnswerTargets, OpposingStrategy } from '../../domain/recommendation-types.ts'
import { hasTag } from '../../domain/creature-types.ts'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'

import type { Card, CommanderDetails, DeckCard } from '../../domain/card-model.ts'
import { cardConstructionError } from '../../domain/commander-construction.ts'
import { commanderLabel } from '../../domain/commander-catalog.ts'
import {
  compareRecommendationScores,
  recommendationScoreRating,
} from '../../domain/recommendation-scoring.ts'
import type {
  PowerTarget,
  RecommendationScoreBreakdown,
} from '../../domain/recommendation-types.ts'
import {
  analyseDeck,
  cardTypes,
  targetKeys,
  targetLabels,
  type DeckTargets,
  type TargetKey,
} from '../../deck-analysis.ts'
import {
  analyzeDeckDoctor,
  deckReviewMode,
  groupDeckCards,
  reconcileDoctorAdditions,
  type DeckDoctorFinding,
  type DeckDoctorSwapRecord,
} from '../../deck-doctor.ts'
import { simulateManaAccess, type ManaAccessSimulation } from '../../deck-simulation.ts'
import {
  doctorSuggestionIsInPlan,
  toggleDoctorSuggestionInPlan,
  type DoctorSuggestion,
} from '../../deck-doctor-suggestions.ts'
import { CommanderCardArt } from './CommanderCardArt.tsx'
import { ManaSymbols } from '../../shared/ManaSymbols.tsx'
import { ReviewCardTile } from './DeckReviewCard.tsx'
import { ModalCloseButton } from '../../shared/CardDetails.tsx'
import { useDialogFocus } from '../../shared/hooks.ts'
import { reviewSteps, type DeckReviewStep } from '../../app/routes.ts'
import { CommanderSummary } from './CommanderSummary.tsx'
import { DeckOverview } from './DeckOverview.tsx'
import { ReviewStatus } from './ReviewStatus.tsx'
import { useVisualPreferences } from '../../shared/VisualPreferencesContext.tsx'
import type { startingDeckSummary } from '../../domain/bulk-add.ts'
import { StartingDeckDraft } from './StartingDeckDraft.tsx'
import { StillNeededCards } from './StillNeededCards.tsx'
import { stillNeededGroups, type OwnedQuantities } from '../../domain/owned-cards.ts'

type DoctorCard = Card | DeckCard

type Props = {
  appHeader: ReactNode
  step: DeckReviewStep
  active: boolean
  changeStep: (step: DeckReviewStep, replace?: boolean) => void
  back: () => void
  openHistory: () => void
  commander: string
  commanderDetails: CommanderDetails | null
  loadingArt: string
  deck: DeckCard[]
  sideboard: DeckCard[]
  commanderCount: number
  deckFormat?: DeckFormat
  commanderColours: string[]
  theme: string
  dismissedSubThemes: string[]
  activeSubThemes: string[]
  deckTargets: DeckTargets
  chooseDeckTarget: (key: TargetKey, value: number) => void
  analysis: ReturnType<typeof analyseDeck>
  displayedTypeCounts: readonly (readonly [string, number])[]
  selectManaValue: (value: number) => void
  selectCards: (label: string, cardNames: string[]) => void
  recommendationSettingsSummary: string
  recommendationQueryKey: string
  recommendationOptionsChanged: boolean
  setPendingReviewChanges: (pending: boolean) => void
  requestExit: (exit: () => void) => void
  openRecommendationSettings: () => void
  candidates: Card[]
  scoreReplacements: (
    cards: Card[],
    remainingDeck: DeckCard[],
  ) => { card: Card; score: RecommendationScoreBreakdown }[]
  suggestFindingChanges: (
    findings: DeckDoctorFinding[],
    candidates: Card[],
  ) => Record<string, DoctorSuggestion[]>
  history: DeckDoctorSwapRecord[]
  error: string
  fetchCandidates: () => Promise<Card[]>
  fetchCommanderAlternatives: () => Promise<Card[]>
  openCard: (card: DoctorCard) => void
  cycleCommanderPrinting: (index: number) => void | Promise<void>
  changeCommander: ReactNode
  applySwapPlan: (
    cuts: { cutIndex: number; cutCard: DeckCard }[],
    additions: Card[],
    moveCutToSideboard: boolean,
  ) => boolean
  closePage: () => void
  undoSwap: (id: string) => Promise<boolean>
  chooseTheme: () => void
  /** Expected opponents (#503), counted in the overview. */
  opposingStrategies: OpposingStrategy[]
  /** Edited answer targets (#565); missing strategies use the default. */
  opposingAnswerTargets: OpposingAnswerTargets
  chooseOpposingAnswerTarget: (strategy: OpposingStrategy, value: number) => void
  /** Cards an app-built starting deck added, while any remain. */
  startingDeck: ReturnType<typeof startingDeckSummary>
  undoStartingDeck: () => void
  /** Owned copies by name; empty without owned cards. */
  ownedCards: OwnedQuantities
  powerTarget: PowerTarget
  /** Read-only details for a card outside the deck, such as a missing combo piece. */
  openCardByName: (name: string) => void
}

const findingKindLabels: Record<DeckDoctorFinding['kind'], string> = {
  'theme-support': 'Theme support',
  'weak-connection': 'No detected link',
  'role-gap': 'Role gap',
  'mana-outlier': 'Mana demand',
}
const doctorGroupPreview = 6
const doctorGroupStep = 12
const emptyDoctorCandidates: Card[] = []
const typeFilters = ['Land', ...cardTypes] as const

function hasCardError(
  card: Card,
  deck: DeckCard[],
  commanderColours: string[],
  deckFormat?: DeckFormat,
) {
  return Boolean(cardConstructionError(card, deck, commanderColours, deckFormat))
}

type SuggestionRowProps = {
  suggestion: DoctorSuggestion
  findingId: string
  selectedCutIndexes: number[]
  selectedAdditionNames: string[]
  hasPendingChanges: boolean
  settingsRefreshPending: boolean
  recommendationOptionsChanged: boolean
  openCard: Props['openCard']
  applySuggestion: (findingId: string, suggestion: DoctorSuggestion) => void
  toggleSuggestionInPlan: (suggestion: DoctorSuggestion) => void
}

function DoctorSuggestionRow(props: SuggestionRowProps) {
  const {
    suggestion,
    findingId,
    selectedCutIndexes,
    selectedAdditionNames,
    hasPendingChanges,
    settingsRefreshPending,
    recommendationOptionsChanged,
    openCard,
    applySuggestion,
    toggleSuggestionInPlan,
  } = props

  const picked = doctorSuggestionIsInPlan(
    {
      cutIndexes: selectedCutIndexes,
      additionNames: selectedAdditionNames,
    },
    suggestion,
  )
  const conflict =
    !picked &&
    (selectedAdditionNames.includes(suggestion.addCard.name) ||
      (suggestion.cut && selectedCutIndexes.includes(suggestion.cut.cutIndex)))
  const applyHelpId = `doctor-apply-${findingId}-${encodeURIComponent(suggestion.addCard.name)}`
  return (
    <div className="doctor-suggestion" key={suggestion.addCard.name}>
      <div className="doctor-suggestion-pair">
        {suggestion.cut && (
          <>
            <ReviewCardTile
              card={suggestion.cut.cutCard}
              status="In deck · cut"
              openCard={openCard}
            />
            <span className="doctor-pair-arrow" aria-hidden="true">
              →
            </span>
          </>
        )}
        <ReviewCardTile card={suggestion.addCard} status="Addition" openCard={openCard} />
      </div>
      <div className="doctor-suggestion-copy">
        <p>{suggestion.impact}</p>
        <div className="doctor-suggestion-actions">
          <button
            className="primary"
            type="button"
            disabled={hasPendingChanges || settingsRefreshPending || recommendationOptionsChanged}
            aria-describedby={hasPendingChanges ? applyHelpId : undefined}
            onClick={() => applySuggestion(findingId, suggestion)}
          >
            {suggestion.cut ? 'Apply swap' : 'Add card'}
          </button>
          <button
            className="export"
            type="button"
            disabled={
              Boolean(conflict) ||
              (!picked && (settingsRefreshPending || recommendationOptionsChanged))
            }
            onClick={() => toggleSuggestionInPlan(suggestion)}
          >
            {picked ? 'Remove from plan' : conflict ? 'Used in another choice' : 'Add to plan'}
          </button>
        </div>
        {hasPendingChanges && (
          <p id={applyHelpId} className="doctor-muted">
            Finish or discard your pending plan before applying directly.
          </p>
        )}
      </div>
    </div>
  )
}

function FindingCardReferences({
  finding,
  deck,
  flaggedNames,
  openCard,
  simulation,
}: {
  finding: DeckDoctorFinding
  deck: DeckCard[]
  flaggedNames: Set<string>
  openCard: Props['openCard']
  simulation: ManaAccessSimulation
}) {
  const [shown, setShown] = useState(doctorGroupStep)
  const cards = finding.cardNames.flatMap((name) => deck.find((item) => item.name === name) ?? [])
  if (!cards.length) return null
  const hidden = cards.length - shown
  return (
    <>
      <div className="doctor-reference-grid">
        {cards.slice(0, shown).map((card) => {
          const signal = finding.cardSignals?.find((item) => item.cardName === card.name)
          return (
            <ReviewCardTile
              key={card.name}
              card={card}
              status={flaggedNames.has(card.name) ? 'In deck · flagged' : 'In deck'}
              openCard={openCard}
            >
              {signal && (
                <details className="doctor-signal-details">
                  <summary>{signal.summary}</summary>
                  <ul>
                    {signal.colourGaps.map(({ colour, required, sources }) => (
                      <li key={colour}>
                        <ManaSymbols symbols={[colour]} /> {required} pip
                        {required === 1 ? '' : 's'}; {sources} mana source
                        {sources === 1 ? '' : 's'}.
                      </li>
                    ))}
                    {signal.simulation && (
                      <li>
                        When drawn, it was payable by turn {signal.simulation.turn} in{' '}
                        {Math.round(signal.simulation.castableChance * 100)}% of simulated hands (
                        {simulation.trials} trials, one free mulligan)
                        {simulation.provisional
                          ? '. Provisional until the deck has 100 cards.'
                          : '.'}
                      </li>
                    )}
                    {simulation.unsupported.includes(card.name) && (
                      <li>Its hybrid, X or Phyrexian cost isn't simulated.</li>
                    )}
                  </ul>
                </details>
              )}
            </ReviewCardTile>
          )
        })}
      </div>
      {hidden > 0 && (
        <button
          className="export doctor-show-more"
          type="button"
          onClick={() => setShown(shown + doctorGroupStep)}
        >
          Show {Math.min(hidden, doctorGroupStep)} more ({hidden} left)
        </button>
      )}
    </>
  )
}

// eslint-disable-next-line max-lines-per-function, sonarjs/cognitive-complexity -- The doctor workflow markup stays intact; its standalone helpers remain checked.
export function DeckDoctorView({
  appHeader,
  step,
  active,
  changeStep,
  back,
  openHistory,
  commander,
  commanderDetails,
  loadingArt,
  deck,
  sideboard,
  commanderCount,
  commanderColours,
  deckFormat,
  theme,
  dismissedSubThemes,
  activeSubThemes,
  deckTargets,
  chooseDeckTarget,
  analysis,
  displayedTypeCounts,
  selectManaValue,
  selectCards,
  recommendationSettingsSummary,
  recommendationQueryKey,
  recommendationOptionsChanged,
  setPendingReviewChanges,
  requestExit,
  openRecommendationSettings,
  candidates,
  scoreReplacements,
  suggestFindingChanges,
  history,
  error,
  fetchCandidates,
  fetchCommanderAlternatives,
  openCard,
  cycleCommanderPrinting,
  changeCommander,
  applySwapPlan,
  undoSwap,
  chooseTheme,
  opposingStrategies,
  opposingAnswerTargets,
  chooseOpposingAnswerTarget,
  closePage,
  startingDeck,
  undoStartingDeck,
  ownedCards,
  powerTarget,
  openCardByName,
}: Props) {
  const { commanderStyling, darkMode } = useVisualPreferences()
  const [candidateFetch, setCandidateFetch] = useState({
    key: '',
    state: 'idle',
    cards: [] as Card[],
    error: '',
  })
  const candidateRequest = useRef(0)
  const previousQueryKey = useRef(recommendationQueryKey)
  const currentFetch = candidateFetch.key === recommendationQueryKey
  const extraCandidates = currentFetch ? candidateFetch.cards : emptyDoctorCandidates
  const candidateState = currentFetch ? candidateFetch.state : 'idle'
  const candidateError = currentFetch ? candidateFetch.error : ''
  const [shownCandidates, setShownCandidates] = useState<Record<string, number>>({})
  const [selectedCutIndexes, setSelectedCutIndexes] = useState<number[]>([])
  const [selectedAdditionNames, setSelectedAdditionNames] = useState<string[]>([])
  const [selectedAdditionCards, setSelectedAdditionCards] = useState<Card[]>([])
  const [settingsRefreshPending, setSettingsRefreshPending] = useState(false)
  const [removedAdditionNames, setRemovedAdditionNames] = useState<string[]>([])
  const [moveCutToSideboard, setMoveCutToSideboard] = useState(false)
  const [suggestionAnnouncement, setSuggestionAnnouncement] = useState('')
  // History length before the last apply; records after it are what that apply changed.
  const [appliedFrom, setAppliedFrom] = useState<number | null>(null)
  const previousAnnouncementContext = useRef({ step, historyCount: history.length })
  const historyOpener = useRef<HTMLButtonElement | null>(null)
  const findingNodes = useRef(new Map<string, HTMLElement>())
  const suggestionFocus = useRef<{ id: string; index: number } | null>(null)
  const [otherCutFilter, setOtherCutFilter] = useState('')
  const [candidateFilter, setCandidateFilter] = useState('all')
  const boardKey = JSON.stringify([deck.map(({ name }) => name), sideboard.map(({ name }) => name)])
  const previousBoards = useRef(boardKey)
  const [exploreCommanders, setExploreCommanders] = useState(false)
  const [commanderCandidates, setCommanderCandidates] = useState<Card[]>([])
  const [commanderState, setCommanderState] = useState<'idle' | 'loading' | 'done' | 'error'>(
    'idle',
  )
  const [commanderError, setCommanderError] = useState('')
  const simulation = useMemo(
    () => simulateManaAccess({ deck, commanderCount }),
    [deck, commanderCount],
  )
  const findings = useMemo<DeckDoctorFinding[]>(
    () =>
      // Saved decks drop type lines; diagnosing before card data loads flags most of the deck.
      analysis.curvePending
        ? []
        : analyzeDeckDoctor({
            deck,
            sideboard,
            commanderCount,
            theme,
            activeSubThemes,
            dismissedSubThemes,
            deckTargets,
            simulation,
          }),
    [
      dismissedSubThemes,
      activeSubThemes,
      analysis.curvePending,
      commanderCount,
      deck,
      deckTargets,
      sideboard,
      simulation,
      theme,
    ],
  )
  const candidatePool = useMemo(
    () => [
      ...new Map(
        [...(recommendationOptionsChanged ? [] : candidates), ...extraCandidates].map((card) => [
          card.name,
          card,
        ]),
      ).values(),
    ],
    [candidates, extraCandidates, recommendationOptionsChanged],
  )
  const findingSuggestions = useMemo(
    () => (step === 'Diagnose' ? suggestFindingChanges(findings, candidatePool) : {}),
    [candidatePool, findings, step, suggestFindingChanges],
  )
  const availableCandidates = candidatePool.filter(
    (card) => !hasCardError(card, deck, commanderColours, deckFormat),
  )
  const ratedCandidates = scoreReplacements(
    availableCandidates.filter((card) => matchesCardFilter(card, candidateFilter)),
    deck.filter((_, index) => !selectedCutIndexes.includes(index)),
  ).sort((left, right) => compareRecommendationScores(left.score, right.score))
  const appliedRecords = appliedFrom === null ? [] : history.slice(appliedFrom)
  const appliedSummary = [
    appliedRecords.flatMap(({ addedCard }) => (addedCard ? [addedCard.name] : [])),
    appliedRecords.flatMap(({ cutCard }) => (cutCard ? [cutCard.name] : [])),
  ]
    .map((names, index) => names.length > 0 && `${index ? 'Cut' : 'Added'} ${names.join(', ')}`)
    .filter(Boolean)
    .join(' · ')
  const flaggedNames = new Set(
    findings
      .filter(({ kind }) => kind === 'weak-connection' || kind === 'mana-outlier')
      .flatMap(({ cardNames }) => cardNames),
  )
  const mainDeckCards = deck.flatMap((card, index) =>
    index >= commanderCount ? [{ card, index }] : [],
  )
  const flaggedGroups = groupDeckCards(
    mainDeckCards.filter(({ card }) => flaggedNames.has(card.name)),
  )
  const otherCards = mainDeckCards.filter(({ card }) => !flaggedNames.has(card.name))
  const otherGroups = otherCutFilter
    ? groupDeckCards(otherCards.filter(({ card }) => matchesCardFilter(card, otherCutFilter)))
    : []
  const mode = deckReviewMode(deck.length)
  const requiredCuts = Math.max(0, deck.length - 100)
  const missingCards = Math.max(0, 100 - deck.length)
  const roleGaps = targetKeys.flatMap((key) => {
    const gap = deckTargets[key] - analysis.counts[key]
    return gap > 0 ? [{ key, gap }] : []
  })
  const selectedCuts = selectedCutIndexes.flatMap((cutIndex) => {
    const cutCard = deck[cutIndex]
    return cutCard ? [{ cutIndex, cutCard }] : []
  })
  const selectedAdditions = selectedAdditionNames.flatMap((name) => {
    const card =
      availableCandidates.find((candidate) => candidate.name === name) ??
      selectedAdditionCards.find((candidate) => candidate.name === name)
    return card ? [card] : []
  })
  const pairCount = Math.min(selectedCuts.length, selectedAdditions.length)
  const projectedSize = deck.length - selectedCuts.length + selectedAdditions.length
  const commanderCards = deck.slice(0, commanderCount)
  const currentCommander = commanderCards[0]
  const commanderTitle =
    commanderCards.map(({ name }) => name).join(' // ') || commanderLabel(commander)
  const planReady =
    !settingsRefreshPending &&
    !recommendationOptionsChanged &&
    selectedCuts.length + selectedAdditions.length > 0 &&
    selectedCuts.length === selectedCutIndexes.length &&
    selectedAdditions.length === selectedAdditionNames.length
  const projectedDeck = planReady
    ? [...deck.filter((_, index) => !selectedCutIndexes.includes(index)), ...selectedAdditions]
    : null
  const projectedAnalysis = projectedDeck ? analyseDeck(projectedDeck) : null
  const selectedThemes = [theme, ...activeSubThemes].filter(Boolean)
  const themeCount = (cards: DoctorCard[]) =>
    cards.slice(commanderCount).filter((card) => selectedThemes.some((tag) => hasTag(card, tag)))
      .length

  useEffect(() => {
    if (previousQueryKey.current === recommendationQueryKey) return
    previousQueryKey.current = recommendationQueryKey
    candidateRequest.current += 1
    setShownCandidates({})
    setSettingsRefreshPending(true)
    setRemovedAdditionNames([])
  }, [recommendationQueryKey])

  useEffect(() => {
    if (recommendationOptionsChanged) {
      setSettingsRefreshPending(true)
      setRemovedAdditionNames((current) => (current.length ? [] : current))
      return
    }
    if (!settingsRefreshPending) return
    const result = reconcileDoctorAdditions(
      selectedAdditionNames,
      availableCandidates.map(({ name }) => name),
    )
    if (result.removedNames.length) {
      setSelectedAdditionNames(result.selectedNames)
      setSelectedAdditionCards((current) =>
        current.filter(({ name }) => !result.removedNames.includes(name)),
      )
      setRemovedAdditionNames(result.removedNames)
    }
    setSettingsRefreshPending(false)
  }, [
    availableCandidates,
    recommendationOptionsChanged,
    selectedAdditionNames,
    settingsRefreshPending,
  ])

  const hasPendingChanges = selectedCutIndexes.length + selectedAdditionNames.length > 0
  const showApplied = appliedRecords.length > 0 && step === 'Diagnose' && !hasPendingChanges
  useLayoutEffect(() => {
    setPendingReviewChanges(hasPendingChanges)
    return () => setPendingReviewChanges(false)
  }, [hasPendingChanges, setPendingReviewChanges])
  const stepHeading = useRef<HTMLHeadingElement>(null)
  const comparisonDialog = useDialogFocus(exploreCommanders, () => setExploreCommanders(false))
  useEffect(() => {
    const previous = previousAnnouncementContext.current
    if (step !== previous.step || history.length < previous.historyCount)
      setSuggestionAnnouncement('')
    previousAnnouncementContext.current = { step, historyCount: history.length }
  }, [history.length, step])
  useLayoutEffect(() => {
    const pending = suggestionFocus.current
    if (!pending) return
    suggestionFocus.current = null
    // A dialog or its restored opener owns focus; only repair focus lost with the applied row.
    if (!active || document.activeElement !== document.body) return
    const nextId = findings[Math.min(pending.index, findings.length - 1)]?.id
    const node =
      findingNodes.current.get(pending.id) ?? (nextId ? findingNodes.current.get(nextId) : null)
    ;(node ?? stepHeading.current)?.focus()
  }, [active, deck, findings])
  useEffect(() => {
    if (!active) return
    const opener = historyOpener.current
    historyOpener.current = null
    if (opener?.isConnected) {
      if (document.activeElement === document.body) opener.focus()
      return
    }
    // Step changes only; the comparison dialog's useDialogFocus owns focus while it opens and closes.
    stepHeading.current?.focus()
  }, [active, step])

  useEffect(() => {
    if (!active) return
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault()
      if (exploreCommanders) setExploreCommanders(false)
      else if (step === 'Diagnose') {
        requestExit(back)
      } else back()
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [active, back, exploreCommanders, requestExit, step])

  useEffect(() => {
    if (previousBoards.current !== boardKey) {
      previousBoards.current = boardKey
      setSelectedCutIndexes([])
      setSelectedAdditionNames([])
      setSelectedAdditionCards([])
    }
  }, [boardKey])

  function toggleIndex(index: number, selected: number[], update: (value: number[]) => void) {
    update(
      selected.includes(index) ? selected.filter((item) => item !== index) : [...selected, index],
    )
  }

  function setGroupCuts(indexes: number[], count: number) {
    setSelectedCutIndexes((selected) => [
      ...selected.filter((index) => !indexes.includes(index)),
      ...indexes.slice(0, count),
    ])
  }

  function filterCandidates(filter: string) {
    setCandidateFilter(filter)
    setShownCandidates({})
  }

  const draftNames = new Set(startingDeck?.cards.map(({ name }) => name))
  const stillNeeded = Object.keys(ownedCards).length ? stillNeededGroups(deck, ownedCards) : null
  function cutGroupTile({ card, indexes }: { card: DeckCard; indexes: number[] }) {
    const flagged = flaggedNames.has(card.name)
    const status = `In deck${draftNames.has(card.name) ? ' · app draft' : ''}${flagged ? ' · flagged' : ''}`
    if (indexes.length > 1)
      return (
        <ReviewCardTile
          key={card.name}
          card={card}
          status={status}
          note={commanderTriggerLink(card, deck.slice(0, commanderCount))}
          openCard={openCard}
          quantity={{
            value: indexes.filter((index) => selectedCutIndexes.includes(index)).length,
            max: indexes.length,
            onChange: (count) => setGroupCuts(indexes, count),
          }}
        />
      )
    const [index] = indexes
    const selected = selectedCutIndexes.includes(index)
    return (
      <ReviewCardTile
        key={card.name}
        card={card}
        status={status}
        note={commanderTriggerLink(card, deck.slice(0, commanderCount))}
        openCard={openCard}
        selection={{
          checked: selected,
          label: 'Cut',
          order: selected ? selectedCutIndexes.indexOf(index) + 1 : undefined,
          onChange: () => toggleIndex(index, selectedCutIndexes, setSelectedCutIndexes),
        }}
      />
    )
  }

  function toggleName(name: string) {
    const card = availableCandidates.find((candidate) => candidate.name === name)
    setRemovedAdditionNames([])
    setSelectedAdditionNames((selected) =>
      selected.includes(name) ? selected.filter((item) => item !== name) : [...selected, name],
    )
    setSelectedAdditionCards((selected) =>
      selected.some((candidate) => candidate.name === name)
        ? selected.filter((candidate) => candidate.name !== name)
        : card
          ? [...selected, card]
          : selected,
    )
  }

  async function findMoreCandidates() {
    const request = ++candidateRequest.current
    const key = recommendationQueryKey
    setCandidateFetch({ key, state: 'loading', cards: extraCandidates, error: '' })
    try {
      const cards = await fetchCandidates()
      if (request === candidateRequest.current)
        setCandidateFetch({ key, state: 'done', cards, error: '' })
    } catch (error) {
      if (request !== candidateRequest.current) return
      setCandidateFetch({
        key,
        state: 'error',
        cards: extraCandidates,
        error: error instanceof Error ? error.message : 'Could not load more cards.',
      })
    }
  }

  async function findCommanderAlternatives(enabled: boolean) {
    setExploreCommanders(enabled)
    setCommanderCandidates([])
    setCommanderError('')
    if (!enabled || commanderCount > 1 || (!theme && !activeSubThemes.length)) return
    setCommanderState('loading')
    try {
      setCommanderCandidates(await fetchCommanderAlternatives())
      setCommanderState('done')
    } catch (error) {
      setCommanderError(error instanceof Error ? error.message : 'Could not search commanders.')
      setCommanderState('error')
    }
  }

  function applyPlan() {
    if (!planReady) return
    const before = history.length
    if (applySwapPlan(selectedCuts, selectedAdditions, moveCutToSideboard)) {
      setAppliedFrom(before)
      setSelectedCutIndexes([])
      setSelectedAdditionNames([])
      setSelectedAdditionCards([])
      setSuggestionAnnouncement('')
      changeStep('Diagnose', true)
    }
  }

  function toggleSuggestionInPlan(suggestion: DoctorSuggestion) {
    const draft = { cutIndexes: selectedCutIndexes, additionNames: selectedAdditionNames }
    const picked = doctorSuggestionIsInPlan(draft, suggestion)
    const next = toggleDoctorSuggestionInPlan(draft, suggestion)
    if (next === draft) return
    setSelectedCutIndexes(next.cutIndexes)
    setSelectedAdditionNames(next.additionNames)
    setSelectedAdditionCards((cards) =>
      picked
        ? cards.filter(({ name }) => name !== suggestion.addCard.name)
        : [...cards, suggestion.addCard],
    )
    setRemovedAdditionNames([])
    setSuggestionAnnouncement(
      `${suggestion.addCard.name} ${picked ? 'removed from' : 'added to'} the pending plan. Not applied yet.`,
    )
  }

  function applySuggestion(findingId: string, suggestion: DoctorSuggestion) {
    // A direct edit would clear the B14 draft through board reconciliation. Never discard it.
    if (hasPendingChanges || settingsRefreshPending || recommendationOptionsChanged) return
    const before = history.length
    if (applySwapPlan(suggestion.cut ? [suggestion.cut] : [], [suggestion.addCard], false)) {
      setAppliedFrom(before)
      suggestionFocus.current = {
        id: findingId,
        index: findings.findIndex(({ id }) => id === findingId),
      }
      setSuggestionAnnouncement(
        suggestion.cut
          ? `Swapped ${suggestion.cut.cutCard.name} for ${suggestion.addCard.name}.`
          : `Added ${suggestion.addCard.name}.`,
      )
    }
  }

  async function undoApplied(records: DeckDoctorSwapRecord[]) {
    for (const record of [...records].reverse()) await undoSwap(record.id)
    setAppliedFrom(null)
    setSuggestionAnnouncement('Undid the last change.')
  }

  const moreCandidates = (
    <div className="doctor-more">
      <button
        className="export"
        type="button"
        disabled={candidateState === 'loading'}
        onClick={() => void findMoreCandidates()}
      >
        {candidateState === 'loading'
          ? 'Searching Scryfall and EDHREC…'
          : candidateState === 'done'
            ? 'Refresh legal recommendations'
            : 'Find more legal replacements'}
      </button>
      {candidateError && (
        <p className="doctor-error form-error" role="alert">
          {candidateError}
        </p>
      )}
    </div>
  )

  const cutSection = (
    <section className="doctor-selection-section" aria-labelledby="doctor-cuts-title">
      <div className="doctor-section-heading">
        <div>
          <p className="eyebrow">Choose what leaves</p>
          <h2 id="doctor-cuts-title">Select cuts</h2>
        </div>
        <span>
          {selectedCutIndexes.length}
          {requiredCuts ? ` of ${requiredCuts}` : ''} selected
        </span>
      </div>
      <p className="doctor-muted">
        {flaggedGroups.length
          ? 'Flagged cards appear first. Filter the rest of the main deck to choose other cuts.'
          : 'No cards are flagged. Filter the main deck by type or role to choose cuts.'}
      </p>
      {flaggedGroups.length > 0 && (
        <div className="doctor-card-grid">{flaggedGroups.map(cutGroupTile)}</div>
      )}
      <label className="doctor-filter">
        Other main-deck cards
        <select value={otherCutFilter} onChange={(event) => setOtherCutFilter(event.target.value)}>
          <option value="">Choose a type or role</option>
          <option value="all">
            All {otherCards.length} card{otherCards.length === 1 ? '' : 's'}
          </option>
          <optgroup label="Card type">
            {typeFilters.map((type) => (
              <option key={type} value={`type:${type}`}>
                {type}
              </option>
            ))}
          </optgroup>
          <optgroup label="Role">
            {targetKeys.map((key) => (
              <option key={key} value={`role:${key}`}>
                {targetLabels[key]}
              </option>
            ))}
          </optgroup>
        </select>
      </label>
      {otherCutFilter &&
        (otherGroups.length ? (
          <div className="doctor-card-grid">{otherGroups.map(cutGroupTile)}</div>
        ) : (
          <p className="doctor-muted">No other main-deck cards match this filter.</p>
        ))}
    </section>
  )

  return (
    <main
      id="deck-doctor-page"
      aria-labelledby="deck-review-title"
      className={`${darkMode ? 'dark ' : ''}deck-doctor-shell${commanderStyling ? ' commander-themed' : ''}`}
    >
      {commanderStyling && commanderDetails?.art.length ? (
        <div className="commander-backdrop" aria-hidden="true">
          {commanderDetails.art.map((image) => (
            <span style={{ backgroundImage: `url(${image})` }} key={image} />
          ))}
        </div>
      ) : null}
      {appHeader}
      <section className="intro commander-header doctor-context">
        <CommanderCardArt
          commander={commander}
          commanderDetails={commanderDetails}
          loadingArt={loadingArt}
          openCommanderCard={(index) => {
            const card = commanderCards[index]
            if (card) openCard(card)
          }}
          cycleCommanderPrinting={cycleCommanderPrinting}
        />
        <CommanderSummary
          commander={commanderTitle}
          colours={commanderDetails?.colours ?? null}
          headingLevel="h2"
          onOpenCommander={() => currentCommander && openCard(currentCommander)}
          changeCommander={changeCommander}
          onCompareCommanders={() => void findCommanderAlternatives(true)}
        />
        <div className="doctor-page-context">
          <div className="section-title">
            <div>
              <p className="eyebrow">Review and refine</p>
              <h1 id="deck-review-title" tabIndex={-1}>
                Deck review
              </h1>
            </div>
            <span>
              {findings.length} finding{findings.length === 1 ? '' : 's'} · {history.length} change
              {history.length === 1 ? '' : 's'}
            </span>
          </div>
          <div className="doctor-context-status">
            <span>
              {sideboard.length} sideboard card{sideboard.length === 1 ? '' : 's'}
            </span>
            {theme && <span>Theme: {theme}</span>}
            {activeSubThemes.length > 0 && (
              <span>
                {activeSubThemes.length} selected sub-theme{activeSubThemes.length === 1 ? '' : 's'}
              </span>
            )}
          </div>
          <div className="doctor-page-actions">
            <button
              className="export"
              type="button"
              onClick={(event) => {
                historyOpener.current = event.currentTarget
                openHistory()
              }}
            >
              Change history ({history.length})
            </button>
            <button
              className="nav-back"
              type="button"
              onClick={() => {
                requestExit(closePage)
              }}
            >
              Back to builder
            </button>
          </div>
        </div>
      </section>
      <div
        className={`doctor-page${step !== 'Diagnose' || hasPendingChanges || showApplied ? ' has-pending-summary' : ''}`}
      >
        <nav className="doctor-navigation" aria-label="Deck review steps">
          <ol>
            {reviewSteps.map((label, index) => (
              <li key={label}>
                <button
                  type="button"
                  aria-current={step === label ? 'step' : undefined}
                  disabled={label === 'Confirm' && step !== 'Confirm' && !planReady}
                  onClick={() => step !== label && changeStep(label)}
                >
                  <span>{index + 1}</span> {label}
                </button>
              </li>
            ))}
          </ol>
        </nav>
        <div className="doctor-section-heading">
          <h2 ref={stepHeading} tabIndex={-1}>
            {step}
          </h2>
          {step !== 'Diagnose' && (
            <button className="nav-back" type="button" onClick={back}>
              {step === 'Confirm' ? 'Back to Choose changes' : 'Back to Diagnose'}
            </button>
          )}
        </div>
        <details className="doctor-intro">
          <summary>How review works</summary>
          <p>
            Counts and findings come from card data and rules text, not a deck grade. Green marks
            detected support; amber marks a possible gap. Findings are prompts, not cut decisions.
            Mana estimates simulate one drawn spell and one land drop per turn; they omit ramp,
            tapped-land timing, mulligans, and card effects. They are not win-rate or full-game
            predictions. Apply a suggestion immediately, or add it to a plan and confirm your
            changes together. Choose changes lets you select cuts and additions by hand. Escape goes
            back one step; at Diagnose it returns to the builder.
          </p>
        </details>
        <div className="doctor-goal-settings">
          <p>
            <b>Recommendation settings:</b> {recommendationSettingsSummary}
            {recommendationOptionsChanged && (
              <span>
                {' '}
                · Refresh replacements below; the builder queue updates with the next
                recommendations.
              </span>
            )}
          </p>
          <button className="export" type="button" onClick={openRecommendationSettings}>
            Adjust goals and filters
          </button>
        </div>
        {suggestionAnnouncement && !showApplied && (
          <p className="doctor-muted" role="status">
            {suggestionAnnouncement}
          </p>
        )}
        {step === 'Diagnose' && error && (
          <p className="doctor-error form-error" role="alert">
            {error}
          </p>
        )}
        {removedAdditionNames.length > 0 && (
          <p className="doctor-muted" role="status">
            Removed from picked additions after settings changed: {removedAdditionNames.join(', ')}.
          </p>
        )}
        {step === 'Diagnose' && mode !== 'review' && (
          <section className="doctor-readiness" aria-labelledby="doctor-readiness-title">
            <div className="doctor-section-heading">
              <div>
                <p className="eyebrow">
                  {deck.length} of 100 cards · {mode === 'build' ? 'Still building' : 'Over 100'}
                </p>
                <h2 id="doctor-readiness-title">
                  {mode === 'build'
                    ? `Add ${missingCards} more card${missingCards === 1 ? '' : 's'}`
                    : `Cut ${requiredCuts} card${requiredCuts === 1 ? '' : 's'} to reach 100`}
                </h2>
              </div>
              {mode === 'trim' && (
                <span>
                  {selectedCutIndexes.length} of {requiredCuts} selected
                </span>
              )}
            </div>
            {mode === 'build' ? (
              <>
                <p>
                  Fill role gaps first. Cuts are optional until the deck nears 100; the full review
                  starts at about 90 cards.
                </p>
                {roleGaps.length > 0 && (
                  <div className="doctor-gap-list">
                    {roleGaps.map(({ key, gap }) => (
                      <button
                        className="export"
                        type="button"
                        key={key}
                        aria-pressed={candidateFilter === `role:${key}`}
                        onClick={() => {
                          filterCandidates(`role:${key}`)
                          changeStep('Choose changes')
                        }}
                      >
                        {targetLabels[key]}: {analysis.counts[key]} of {deckTargets[key]} · add{' '}
                        {gap}
                      </button>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <>
                <p>
                  Commander decks hold exactly 100 cards. Flagged cards are listed first; add
                  replacements only if you want to swap.
                </p>
                <button
                  className="nav-forward"
                  type="button"
                  onClick={() => changeStep('Choose changes')}
                >
                  Choose cuts
                </button>
              </>
            )}
          </section>
        )}
        {step === 'Diagnose' && startingDeck && (
          <StartingDeckDraft summary={startingDeck} openCard={openCard} undo={undoStartingDeck} />
        )}
        {step === 'Diagnose' && (
          <>
            <div id="deck-review-overview" tabIndex={-1}>
              <DeckOverview
                powerTarget={powerTarget}
                openCard={openCard}
                openCardByName={openCardByName}
                deck={deck}
                sideboardCount={sideboard.length}
                commanderCount={commanderCount}
                commanderColours={commanderColours}
                theme={theme}
                activeSubThemes={activeSubThemes}
                analysis={analysis}
                deckTargets={deckTargets}
                chooseDeckTarget={chooseDeckTarget}
                displayedTypeCounts={displayedTypeCounts}
                selectManaValue={(value) => {
                  requestExit(() => selectManaValue(value))
                }}
                selectCards={(label, names) => {
                  requestExit(() => selectCards(label, names))
                }}
                chooseTheme={() => requestExit(chooseTheme)}
                opposingStrategies={opposingStrategies}
                opposingAnswerTargets={opposingAnswerTargets}
                chooseOpposingAnswerTarget={chooseOpposingAnswerTarget}
                chooseOpponents={openRecommendationSettings}
                stillNeeded={
                  stillNeeded
                    ? {
                        count: stillNeeded.reduce((sum, { needed }) => sum + needed, 0),
                        show: () => {
                          const section = document.getElementById('still-needed')
                          section?.scrollIntoView({ block: 'start' })
                          section?.focus({ preventScroll: true })
                        },
                      }
                    : undefined
                }
              />
            </div>
            <section
              id="doctor-diagnosis"
              tabIndex={-1}
              className="doctor-findings"
              aria-labelledby="doctor-diagnosis-title"
            >
              <div className="doctor-section-heading">
                <div>
                  <p className="eyebrow">What to check</p>
                  <h2 id="doctor-diagnosis-title">Findings</h2>
                </div>
                <span>
                  {findings.length} finding{findings.length === 1 ? '' : 's'}
                </span>
              </div>
              {mode === 'review' && missingCards > 0 && (
                <article
                  className="doctor-finding"
                  tabIndex={-1}
                  aria-label={`${missingCards} slots open`}
                  ref={(node) => {
                    if (node) findingNodes.current.set('open-slots', node)
                  }}
                >
                  <ReviewStatus kind="neutral" label="Open slots" />
                  <h3>
                    {missingCards} slot{missingCards === 1 ? '' : 's'} open
                  </h3>
                  <p className="doctor-muted">
                    The deck has {deck.length} of 100 cards. These additions fill the gap without
                    cutting anything.
                  </p>
                  <div className="doctor-suggestion-grid">
                    {ratedCandidates.slice(0, Math.max(3, missingCards)).map(({ card }) => (
                      <DoctorSuggestionRow
                        key={card.name}
                        suggestion={{ addCard: card, impact: card.reason || 'Fills an open slot.' }}
                        findingId="open-slots"
                        selectedCutIndexes={selectedCutIndexes}
                        selectedAdditionNames={selectedAdditionNames}
                        hasPendingChanges={hasPendingChanges}
                        settingsRefreshPending={settingsRefreshPending}
                        recommendationOptionsChanged={recommendationOptionsChanged}
                        openCard={openCard}
                        applySuggestion={applySuggestion}
                        toggleSuggestionInPlan={toggleSuggestionInPlan}
                      />
                    ))}
                  </div>
                </article>
              )}
              {findings.length ? (
                findings.map((finding) => (
                  <article
                    className="doctor-finding"
                    key={finding.id}
                    tabIndex={-1}
                    aria-label={finding.title}
                    ref={(node) => {
                      if (node) findingNodes.current.set(finding.id, node)
                      else findingNodes.current.delete(finding.id)
                    }}
                  >
                    <ReviewStatus kind="attention" label={findingKindLabels[finding.kind]} />
                    <h3>{finding.title}</h3>
                    <p>{finding.summary}</p>
                    {finding.evidence.length > 0 && (
                      <ul>
                        {finding.evidence.map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    )}
                    <FindingCardReferences
                      finding={finding}
                      deck={deck}
                      flaggedNames={flaggedNames}
                      openCard={openCard}
                      simulation={simulation}
                    />
                    <div className="doctor-suggestions">
                      <h4>{mode === 'build' ? 'Suggested additions' : 'Suggested swaps'}</h4>
                      {findingSuggestions[finding.id]?.length ? (
                        <div className="doctor-suggestion-grid">
                          {findingSuggestions[finding.id].map((suggestion) => (
                            <DoctorSuggestionRow
                              key={suggestion.addCard.name}
                              suggestion={suggestion}
                              findingId={finding.id}
                              selectedCutIndexes={selectedCutIndexes}
                              selectedAdditionNames={selectedAdditionNames}
                              hasPendingChanges={hasPendingChanges}
                              settingsRefreshPending={settingsRefreshPending}
                              recommendationOptionsChanged={recommendationOptionsChanged}
                              openCard={openCard}
                              applySuggestion={applySuggestion}
                              toggleSuggestionInPlan={toggleSuggestionInPlan}
                            />
                          ))}
                        </div>
                      ) : (
                        <p className="doctor-muted">
                          {mode === 'build'
                            ? 'No suitable addition found for this finding in the current candidates.'
                            : 'No safe swap found for this finding in the current candidates.'}
                        </p>
                      )}
                    </div>
                  </article>
                ))
              ) : analysis.curvePending ? (
                <p className="doctor-empty" aria-busy="true">
                  Checking card data…
                </p>
              ) : (
                <p className="doctor-empty">
                  No findings at the current settings. The heuristics cannot verify every
                  interaction.
                </p>
              )}
              {hasPendingChanges && (
                <p className="doctor-muted">
                  Apply or discard your pending plan before applying suggestions directly. You can
                  still add other suggestions to the plan.
                </p>
              )}
              {findings.length > 0 && moreCandidates}
            </section>
            {stillNeeded && (
              <StillNeededCards
                groups={stillNeeded}
                openCard={openCard}
                selectCards={(label, names) => requestExit(() => selectCards(label, names))}
              />
            )}
            <button
              className="nav-forward"
              type="button"
              onClick={() => changeStep('Choose changes')}
            >
              Choose changes
            </button>
          </>
        )}

        {step === 'Choose changes' && (
          <div id="doctor-changes" className="doctor-change-panel">
            {mode === 'build' ? (
              <details className="doctor-other-cuts">
                <summary>Optional: choose cards to cut</summary>
                {cutSection}
              </details>
            ) : (
              cutSection
            )}

            <section
              id="doctor-adds"
              tabIndex={-1}
              className="doctor-selection-section"
              aria-labelledby="doctor-adds-title"
            >
              <div className="doctor-section-heading">
                <div>
                  <p className="eyebrow">Choose what joins</p>
                  <h2 id="doctor-adds-title">Select additions</h2>
                </div>
                <span>{selectedAdditionNames.length} selected</span>
              </div>
              <p className="doctor-muted">
                Candidates are ranked for your goal and the deck after the selected cuts. Stars show
                fit, not power or win rate.
              </p>
              <label className="doctor-filter">
                Show candidates for
                <select
                  value={candidateFilter}
                  onChange={(event) => filterCandidates(event.target.value)}
                >
                  <option value="all">Any role or theme</option>
                  <optgroup label="Role">
                    {targetKeys.map((key) => {
                      const gap = roleGaps.find((item) => item.key === key)?.gap
                      return (
                        <option key={key} value={`role:${key}`}>
                          {targetLabels[key]}
                          {gap ? ` (${gap} below target)` : ''}
                        </option>
                      )
                    })}
                  </optgroup>
                  {selectedThemes.length > 0 && (
                    <optgroup label="Theme">
                      {selectedThemes.map((tag) => (
                        <option key={tag} value={`tag:${tag}`}>
                          {tag}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </label>
              {ratedCandidates.length ? (
                <>
                  {(candidateFilter === 'all'
                    ? [
                        { key: 'all', label: 'Best overall' },
                        ...roleGaps.map(({ key, gap }) => ({
                          key: `role:${key}`,
                          label: `${targetLabels[key]} · ${gap} below target`,
                        })),
                        ...selectedThemes.map((tag) => ({ key: `tag:${tag}`, label: tag })),
                      ]
                    : [{ key: candidateFilter, label: '' }]
                  ).map(({ key, label }) => {
                    const groupCandidates = ratedCandidates.filter(({ card }) =>
                      matchesCardFilter(card, key),
                    )
                    if (!groupCandidates.length) return null
                    const shown =
                      shownCandidates[key] ??
                      (candidateFilter === 'all' ? doctorGroupPreview : doctorGroupStep)
                    const hidden = groupCandidates.length - shown
                    return (
                      <section className="doctor-candidate-group" key={key}>
                        {label && (
                          <h3>
                            {label} <span>{groupCandidates.length}</span>
                          </h3>
                        )}
                        <div
                          className="doctor-card-grid doctor-additions-grid"
                          role="region"
                          aria-label={`${label || 'Addition'} candidates`}
                        >
                          {groupCandidates.slice(0, shown).map(({ card, score }) => {
                            const selected = selectedAdditionNames.includes(card.name)
                            return (
                              <ReviewCardTile
                                key={card.name}
                                card={card}
                                openCard={openCard}
                                note={[
                                  card.reason,
                                  score.theme > 0 && 'Matches your theme',
                                  score.deckNeeds > 0 && 'Fills a needed role',
                                  score.manaFitPenalty < 0 && 'Check mana support',
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                                fit={recommendationScoreRating(score.total)}
                                selection={{
                                  checked: selected,
                                  label: 'Add',
                                  order: selected
                                    ? selectedAdditionNames.indexOf(card.name) + 1
                                    : undefined,
                                  onChange: () => toggleName(card.name),
                                }}
                              />
                            )
                          })}
                        </div>
                        {hidden > 0 && (
                          <button
                            className="export doctor-show-more"
                            type="button"
                            onClick={() =>
                              setShownCandidates((current) => ({
                                ...current,
                                [key]: shown + doctorGroupStep,
                              }))
                            }
                          >
                            Show {Math.min(hidden, doctorGroupStep)} more ({hidden} left)
                          </button>
                        )}
                      </section>
                    )
                  })}
                </>
              ) : (
                <p className="doctor-muted">
                  {candidateFilter === 'all'
                    ? 'No legal replacement cards in the current queue.'
                    : 'No legal candidates match this filter. Choose another or find more below.'}
                </p>
              )}
              {moreCandidates}
            </section>
          </div>
        )}

        {step === 'Confirm' && (
          <section className="doctor-plan" aria-labelledby="doctor-plan-title">
            <div className="doctor-section-heading">
              <div>
                <p className="eyebrow">Review before applying</p>
                <h2 id="doctor-plan-title">Proposed changes</h2>
              </div>
              <span>
                {selectedCuts.length + selectedAdditions.length} change
                {selectedCuts.length + selectedAdditions.length === 1 ? '' : 's'}:{' '}
                {selectedCuts.length} cut{selectedCuts.length === 1 ? '' : 's'} ·{' '}
                {selectedAdditions.length} addition{selectedAdditions.length === 1 ? '' : 's'}
              </span>
            </div>
            {pairCount > 0 && (
              <div className="doctor-plan-pairs">
                {Array.from({ length: pairCount }, (_, index) => (
                  <div
                    className="doctor-plan-pair"
                    key={`${index}:${selectedCuts[index].cutCard.name}`}
                  >
                    <span className="doctor-pair-number">Swap {index + 1}</span>
                    <ReviewCardTile
                      card={selectedCuts[index].cutCard}
                      status="In deck · cut"
                      openCard={openCard}
                    />
                    <span className="doctor-pair-arrow" aria-hidden="true">
                      →
                    </span>
                    <ReviewCardTile
                      card={selectedAdditions[index]}
                      status="Replacement"
                      openCard={openCard}
                    />
                  </div>
                ))}
              </div>
            )}
            {selectedCuts.length > pairCount && (
              <>
                <h3>Cut without replacement</h3>
                <div className="doctor-card-grid">
                  {selectedCuts.slice(pairCount).map(({ cutIndex, cutCard }) => (
                    <ReviewCardTile
                      key={cutIndex}
                      card={cutCard}
                      status="In deck · cut"
                      openCard={openCard}
                    />
                  ))}
                </div>
              </>
            )}
            {selectedAdditions.length > pairCount && (
              <>
                <h3>Add without cutting</h3>
                <div className="doctor-card-grid">
                  {selectedAdditions.slice(pairCount).map((card) => (
                    <ReviewCardTile
                      key={card.name}
                      card={card}
                      status="Addition"
                      openCard={openCard}
                    />
                  ))}
                </div>
              </>
            )}
            {!selectedCutIndexes.length && !selectedAdditionNames.length ? (
              <p className="doctor-muted">Select cards to cut or add to review the plan.</p>
            ) : (
              <p className="doctor-muted" role="status">
                Deck size after applying: {deck.length} → {projectedSize} card
                {projectedSize === 1 ? '' : 's'}
                {projectedSize < 100
                  ? ` (${100 - projectedSize} short of 100)`
                  : projectedSize > 100
                    ? ` (${projectedSize - 100} over 100)`
                    : ''}
                .
              </p>
            )}
            {projectedDeck && projectedAnalysis && (
              <div className="doctor-impact" role="status">
                <h3>After these changes</h3>
                <p>
                  {targetKeys.map((role) => (
                    <span
                      key={role}
                      className={
                        projectedAnalysis.counts[role] === analysis.counts[role]
                          ? undefined
                          : 'changed'
                      }
                    >
                      {targetLabels[role]}: {analysis.counts[role]} →{' '}
                      {projectedAnalysis.counts[role]}
                      {projectedAnalysis.counts[role] < deckTargets[role] &&
                        projectedAnalysis.counts[role] < analysis.counts[role] && (
                          <em> (below your target)</em>
                        )}
                    </span>
                  ))}
                  {selectedThemes.length > 0 && (
                    <span
                      className={
                        themeCount(projectedDeck) === themeCount(deck) ? undefined : 'changed'
                      }
                    >
                      Theme matches: {themeCount(deck)} → {themeCount(projectedDeck)}
                    </span>
                  )}
                </p>
              </div>
            )}
            {deckFormat !== 'brawl' && selectedCuts.length > 0 && (
              <label className="doctor-checkbox">
                <input
                  type="checkbox"
                  checked={moveCutToSideboard}
                  onChange={(event) => setMoveCutToSideboard(event.target.checked)}
                />
                Move cut cards to the sideboard
              </label>
            )}
            {error && (
              <p className="doctor-error form-error" role="alert">
                {error}
              </p>
            )}
          </section>
        )}
      </div>

      {exploreCommanders && (
        <div
          className="modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setExploreCommanders(false)
          }}
        >
          <section
            {...comparisonDialog}
            className="export-modal doctor-commander"
            role="dialog"
            aria-modal="true"
            aria-labelledby="doctor-commander-title"
          >
            <div className="export-heading">
              <div>
                <p className="eyebrow">Optional comparison</p>
                <h2 id="doctor-commander-title">Compare commanders</h2>
              </div>
              <ModalCloseButton
                label="Close commander comparison"
                onClick={() => setExploreCommanders(false)}
              />
            </div>
            {commanderCount > 1 ? (
              <p>
                Partner-pair alternatives are not compared. Your current commanders stay unchanged.
              </p>
            ) : !theme && !activeSubThemes.length ? (
              <div className="doctor-commander-empty">
                <p>Choose a theme in the builder to compare commander options.</p>
                <button
                  className="export"
                  type="button"
                  onClick={() => {
                    setExploreCommanders(false)
                    requestExit(chooseTheme)
                  }}
                >
                  Choose a theme
                </button>
              </div>
            ) : (
              <>
                <p>Compare theme-compatible commanders without changing your deck.</p>
                {exploreCommanders && (
                  <div className="doctor-commander-results" aria-live="polite">
                    {commanderState === 'loading' && <p>Searching Commander-legal options…</p>}
                    {commanderState === 'error' && (
                      <p className="doctor-error form-error" role="alert">
                        {commanderError}
                      </p>
                    )}
                    {commanderState === 'done' && commanderCandidates.length === 0 && (
                      <p>No Commander-legal alternative found for this theme and deck identity.</p>
                    )}
                    {currentCommander && commanderCandidates.length > 0 && (
                      <div className="doctor-commander-current">
                        <ReviewCardTile
                          card={currentCommander}
                          status="In deck"
                          openCard={openCard}
                        />
                      </div>
                    )}
                    {commanderCandidates.map((candidate) => {
                      const candidateColours = candidate.colorIdentity ?? []
                      const added = candidateColours.filter(
                        (colour) => !commanderColours.includes(colour),
                      )
                      const removed = commanderColours.filter(
                        (colour) => !candidateColours.includes(colour),
                      )
                      return (
                        <article className="doctor-commander-option" key={candidate.name}>
                          <ReviewCardTile
                            card={candidate}
                            status="Alternative"
                            openCard={openCard}
                          />
                          <p>
                            {added.length ? (
                              <>
                                Adds <ManaSymbols symbols={added} /> to identity.{' '}
                              </>
                            ) : null}
                            {removed.length ? (
                              <>
                                Drops unused <ManaSymbols symbols={removed} />.
                              </>
                            ) : (
                              'Keeps the current colour access.'
                            )}
                          </p>
                        </article>
                      )
                    })}
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      )}
      {showApplied && (
        <div className="doctor-apply-bar doctor-applied" role="region" aria-label="Applied changes">
          <div role="status">
            <strong>Applied: {appliedSummary}</strong>
            <span>Deck: {deck.length} / 100 · Also listed in Change history</span>
          </div>
          <div className="doctor-applied-actions">
            <button
              className="export"
              type="button"
              onClick={() => void undoApplied(appliedRecords)}
            >
              Undo
            </button>
            <button className="export" type="button" onClick={() => setAppliedFrom(null)}>
              Dismiss
            </button>
            <button
              className="nav-forward"
              type="button"
              onClick={() => changeStep('Choose changes')}
            >
              Choose more changes
            </button>
          </div>
        </div>
      )}
      {(step !== 'Diagnose' || hasPendingChanges) && (
        <div className="doctor-apply-bar" role="region" aria-label="Pending changes">
          <div aria-live="polite">
            <strong>
              Cutting {selectedCuts.length} · Adding {selectedAdditions.length}
            </strong>
            <span>
              Deck: {deck.length} → {projectedSize} / 100 · Not applied yet
            </span>
          </div>
          {step === 'Diagnose' ? (
            <button
              className="nav-forward"
              type="button"
              onClick={() => changeStep('Choose changes')}
            >
              Continue choosing changes
            </button>
          ) : step === 'Choose changes' ? (
            <button
              className="nav-forward"
              type="button"
              disabled={!planReady}
              onClick={() => changeStep('Confirm')}
            >
              Confirm changes
            </button>
          ) : (
            <button
              className="primary doctor-apply"
              type="button"
              disabled={!planReady}
              onClick={applyPlan}
            >
              Apply {selectedCuts.length + selectedAdditions.length} change
              {selectedCuts.length + selectedAdditions.length === 1 ? '' : 's'}
            </button>
          )}
        </div>
      )}
    </main>
  )
}
