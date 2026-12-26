import { brawlBasicType } from '../domain/commander-construction.ts'
import { targetError, completesPair } from '../domain/brackets.ts'
import { dismissedThemeCounts } from '../domain/recommendation-themes.ts'
import { chooseLandsOpen } from './routes.ts'
import { hasTag } from '../domain/creature-types.ts'
import {
  analyseDeck,
  matchesCardType,
  basicLandNames,
  basicLandPlan,
  landFillReady,
  cardTypes,
  deckGuidance,
  displayDeckSection,
  addsToSideboard,
  isBasicLandName,
  rolesForCard,
  targetKeys,
  targetLabels,
} from '../deck-analysis.ts'
import { planBasics, planLandFill } from '../domain/land-plan.ts'
import {
  deckCommanders,
  landFillCandidates,
  landPlanAllowed,
  selectedThemes,
  type LandFillCandidateInput,
} from '../domain/bulk-add.ts'
import { colourThemes, commanderNames, deckSections } from '../domain/commander-catalog.ts'
import type { Card, DeckCard, ScryfallCard } from '../domain/card-model.ts'
import {
  compareRecommendationScores,
  findSynergyPair,
  manaSupportFromAnalysis,
  recommendationScoreBreakdown,
  sharedThemes,
  supportedThemes,
  themeEvidence,
  themeMatchesSearch,
  type ThemeEvidence,
} from '../recommendations.ts'

import { focusedRecommendations, withinPriceCap } from '../domain/recommendation-tuning.ts'
import { powerName, powerFilters } from '../domain/brackets.ts'
import { priorityLabels } from '../domain/glossary.ts'
import type { PowerTarget } from '../domain/recommendation-types.ts'
import { setPickerRows } from '../domain/set-picker.ts'
import { buildRecommendationContext } from '../domain/recommendation-context.ts'
import { comboCompletions, type ComboLink } from '../domain/combo-index.ts'
import { describeRemainingBudget, remainingDeckBudget } from '../domain/deck-price.ts'
import { activeOwnershipMode, allowedByOwnership, ownedCardReason } from '../domain/owned-cards.ts'
import type { DeckDoctorFinding } from '../deck-doctor.ts'
import { suggestDeckDoctorChanges } from '../deck-doctor-suggestions.ts'
import { deckDataStatus, recommendationDataError } from '../domain/deck-data-status.ts'
import {
  normalizeOpposingStrategies,
  opposingAnswerEvidence,
  opposingAnswerLabel,
  opposingAnswers,
  opposingStrategyLabel,
} from '../domain/opposing-strategies.ts'
import { opposingStrategyTerms } from '../domain/glossary.ts'
import { setAsideCards } from '../domain/decision-undo.ts'
import { gameChangersAtLimit } from '../domain/play-style.ts'
import { findThemeAlternative, type AlternativeSource } from '../domain/theme-alternative.ts'
import { themeFavouriteHolds } from '../domain/favourite-holds.ts'
import type { OpposingStrategy } from '../domain/recommendation-types.ts'

export type BuilderDataDeps = Record<string, any>

export { displayDeckSection } from '../deck-analysis.ts'

function buildThemeData(deps: BuilderDataDeps) {
  const { commanderDetails, deck, activeSubThemes, theme, dismissedSubThemes, subThemeSearch } =
    deps
  const primaryTheme = colourThemes[commanderDetails?.colours[0] ?? 'C']
  const secondaryTheme =
    colourThemes[commanderDetails?.colours[1] ?? commanderDetails?.colours[0] ?? 'C']
  const deckCards = deck.slice(commanderNames(deps.commander).length)
  const dismissals = dismissedThemeCounts(dismissedSubThemes)
  const inferredSubThemes =
    activeSubThemes.length < 2
      ? sharedThemes(deckCards, [theme, ...activeSubThemes])
          .filter(
            (name) =>
              deckCards.filter((card: Card) => hasTag(card, name)).length >
              (dismissals.get(name) ?? -1),
          )
          .slice(0, 1)
      : []
  const inferredThemeOptions: string[] = [
    ...new Set<string>(deckCards.flatMap((card: Card) => card.tags)),
  ].filter((name) => supportedThemes.includes(name))
  const subThemeOptions: string[] = [
    ...new Set([...deps.commanderSubThemes, ...inferredThemeOptions, ...supportedThemes]),
  ]
  const filteredSubThemes = subThemeOptions.filter(
    (name) =>
      themeMatchesSearch(name, subThemeSearch) && name !== theme && !activeSubThemes.includes(name),
  )
  return {
    primaryTheme,
    secondaryTheme,
    deckCards,
    inferredSubThemes,
    inferredThemeOptions,
    subThemeOptions,
    filteredSubThemes,
  }
}

function buildCollectionData(deps: BuilderDataDeps) {
  const {
    collectionBrowserCards,
    collectionBrowserType,
    collectionBrowserMana,
    collectionSearch,
    setOptions,
    showSupplementalSets,
    queue,
    deck,
    sideboard,
  } = deps
  const filteredCollectionCards = collectionBrowserCards.filter((card: ScryfallCard) => {
    const type =
      collectionBrowserType === 'all' ||
      card.type_line.toLowerCase().includes(collectionBrowserType)
    const mana = collectionBrowserMana.trim()
    const value = mana ? Number(mana) : NaN
    return (
      type &&
      (!mana ||
        (Number.isFinite(value) && (value >= 7 ? (card.cmc ?? 0) >= 7 : (card.cmc ?? 0) === value)))
    )
  })
  const setRows = setPickerRows(setOptions, collectionSearch, showSupplementalSets)
  const collectionSetLabel = (code: string) => {
    const set = setOptions.find((item: any) => item.code === code)
    if (set) return set.name
    const card = [...queue, ...deck, ...sideboard, ...collectionBrowserCards].find(
      (item: any) => item.set === code,
    )
    const name = card && ('set_name' in card ? card.set_name : (card as DeckCard).setName)
    return name && name.toLowerCase() !== code ? name : code.toUpperCase()
  }
  return { filteredCollectionCards, setRows, collectionSetLabel }
}

function healthSuggestionCards(deps: BuilderDataDeps, missingHealthRoles: string[]): Card[] {
  const { deck, commanderDetails } = deps
  const healthSuggestions =
    deps.recommendationStyle === 'thematic' && !deps.prioritizeDeckHealth
      ? deps.queue
          .slice(4)
          .filter(
            (card: Card, index: number, cards: Card[]) =>
              !recommendationDataError(
                card,
                deck,
                commanderDetails?.colours ?? [],
                deps.excludeGameChangers,
                deps.powerTarget,
                deck,
                deps.comboLinks,
                deps.deckFormat,
              ) &&
              rolesForCard(card).some((role) => missingHealthRoles.includes(role)) &&
              cards.findIndex((item) => item.name === card.name) === index,
          )
          .slice(0, 3)
      : []
  return healthSuggestions
}

/** The role-aware land plan Choose lands shows (#589); the starting deck runs the same planner. */
export function buildLandPlan(deps: BuilderDataDeps) {
  const { deck, commanderDetails, deckTargets } = deps
  const identity: string[] = commanderDetails?.colours ?? []
  const input: LandFillCandidateInput = {
    deckFormat: deps.deckFormat,
    deck,
    sideboard: deps.sideboard ?? [],
    queue: deps.queue ?? [],
    deferredCards: deps.deferredCards ?? [],
    decisions: deps.decisions ?? {},
    ignoredCards: deps.ignoredCards ?? [],
    maxPrice: deps.maxPrice ?? null,
    powerTarget: deps.powerTarget ?? 'upgraded',
    collectionMode: deps.collectionMode,
    collectionSets: deps.collectionSets ?? [],
    ownedCards: deps.ownedCards,
    ownershipMode: deps.ownershipMode,
  }
  return planLandFill<Card>({
    deck,
    commanders: deckCommanders({ commander: deps.commander ?? '', deck }),
    themes: selectedThemes({
      theme: deps.theme ?? '',
      activeSubThemes: deps.activeSubThemes ?? [],
    }),
    identity,
    landTarget: deckTargets.lands,
    power: input.powerTarget,
    candidates: landFillCandidates(
      input,
      identity,
      Boolean(deps.excludeGameChangers || (deps.limitGameChangers && gameChangersAtLimit(deck))),
    ),
    maxPrice: deps.maxPrice,
    remainingBudget: remainingDeckBudget(deps.deckBudget, deck),
    allowed: landPlanAllowed(deck, identity, {
      deckFormat: deps.deckFormat,
      excludeGameChangers: deps.excludeGameChangers,
      limitGameChangers: deps.limitGameChangers,
      powerTarget: input.powerTarget,
      comboLinks: deps.comboLinks,
    }),
  })
}

function colourlessBrawlBasics(deck: DeckCard[]) {
  const chosen = deck.map(brawlBasicType).find(Boolean)
  return ['Wastes', ...(chosen ? [chosen] : Object.values(basicLandNames))]
}
function buildDeckData(deps: BuilderDataDeps) {
  const { deck, commander, commanderDetails, deckTargets } = deps
  const analysis = analyseDeck(deck)
  const manaSupport = manaSupportFromAnalysis(analysis, deckTargets)
  const missingHealthRoles = targetKeys.filter((key) => analysis.counts[key] < deckTargets[key])
  const guidance = deckGuidance(deck.length, analysis.counts, deckTargets)
  const healthSuggestions = healthSuggestionCards(deps, missingHealthRoles)
  const calculatedLandTarget = deckTargets.lands
  const basicLands = basicLandPlan(
    commanderDetails?.colours ?? [],
    analysis.required,
    analysis.counts.lands,
    calculatedLandTarget,
    deck.length,
    analysis.produced,
  )
  const landGap = basicLands.reduce((sum, land) => sum + land.count, 0)
  // Planned only while Choose lands is open, details over it included: role detection reads every
  // candidate and deck card.
  const landPlan = chooseLandsOpen(deps.activeModal, deps.builderModeReturn)
    ? buildLandPlan(deps)
    : null
  const identity: string[] = commanderDetails?.colours ?? []
  const landPlanBasics = (chosen: Card[]) =>
    planBasics(deck, identity, calculatedLandTarget, chosen)
  const showLandFill = landFillReady(deck.length, analysis.counts.lands, calculatedLandTarget)
  const indexedDeck: { card: DeckCard; index: number }[] = deck.map(
    (card: DeckCard, index: number) => ({ card, index }),
  )
  const commanders = indexedDeck.slice(0, commanderNames(commander).length)
  const groupedBasics = [
    ...new Set(
      indexedDeck.filter(({ card }) => isBasicLandName(card.name)).map(({ card }) => card.name),
    ),
  ].map((name: string) => ({
    name,
    cards: indexedDeck.filter(({ card }) => card.name === name),
  }))
  const mainboardDeck = indexedDeck.slice(commanderNames(commander).length)
  const deckGroups = deckSections
    .map((section) => {
      const cards =
        section === 'Commander'
          ? commanders
          : mainboardDeck.filter(
              ({ card }) => displayDeckSection(card) === section && !isBasicLandName(card.name),
            )
      return {
        section,
        cards,
        count:
          cards.length +
          (section === 'Lands'
            ? groupedBasics.reduce((sum, basic) => sum + basic.cards.length, 0)
            : 0),
      }
    })
    .filter(({ section, cards }) => cards.length || (section === 'Lands' && groupedBasics.length))
  const legalBasicNames = commanderDetails?.colours.length
    ? commanderDetails.colours.map(
        (colour: string) => basicLandNames[colour as keyof typeof basicLandNames],
      )
    : deps.deckFormat === 'brawl'
      ? colourlessBrawlBasics(deck)
      : ['Wastes']
  const displayedTypeCounts = [
    ['Land', analysis.counts.lands],
    ...cardTypes.map((type) => [type, analysis.typeCounts[type]] as const),
    ['Other', deck.filter((card: Card) => matchesCardType(card, 'Other')).length],
  ] as const
  const maxTypeCount = Math.max(1, ...displayedTypeCounts.map(([, count]) => count))
  return {
    analysis,
    manaSupport,
    missingHealthRoles,
    healthSuggestions,
    guidance,
    calculatedLandTarget,
    basicLands,
    landGap,
    landPlan,
    landPlanBasics,
    showLandFill,
    groupedBasics,
    deckGroups,
    legalBasicNames,
    displayedTypeCounts,
    maxTypeCount,
    manaColours: ['W', 'U', 'B', 'R', 'G'] as const,
  }
}

const roleNouns: Record<string, string> = {
  ramp: 'ramp',
  draw: 'card draw',
  removal: 'removal',
  wipes: 'a board wipe',
}

function deckShare(inclusion: number) {
  return inclusion < 1 ? 'under 1%' : `${Math.round(inclusion)}%`
}

function evidenceSentence(card: Card, commander: string) {
  const share = card.inclusion === undefined ? '' : deckShare(card.inclusion)
  if (card.source === 'edhrec') {
    if (card.reason === 'Commander synergy')
      return share
        ? `High synergy with ${commander}; in ${share} of its decks on EDHREC.`
        : `EDHREC rates it a high-synergy card for ${commander}.`
    if (card.reason === 'Interesting new pick')
      return share
        ? `A new card already in ${share} of ${commander} decks on EDHREC.`
        : `A new card ${commander} players have started trying.`
    return share
      ? `In ${share} of ${commander} decks on EDHREC.`
      : `Commonly played in ${commander} decks on EDHREC.`
  }
  const sentences: Record<string, string> = {
    'Interesting new pick': 'A less common card that fits your deck’s themes.',
    'Land or mana': 'A popular land in your colours.',
    'Mana support': 'A popular mana source in your colours.',
    'Popular inclusion': 'A popular Commander card in your colours.',
    'Fills a role gap': 'Scryfall tags it for a role your deck is short on.',
    'Matches commander text': 'Its text matches a mechanic on your commander.',
    'Collection match': 'Comes from a set you chose to build with.',
    [ownedCardReason]: 'A card you own that suits your commander’s colours.',
    'Theme-compatible commander': 'A commander that shares your deck’s theme.',
  }
  return sentences[card.reason] ?? `${card.reason}.`
}

export type Explanation = {
  label: string
  sentence: string
  /** The reason leads with theme fit; other evidence must not replace it. */
  themeFit?: true
  /** Theme first (#560): the card matches no selected theme tag. Never set with `themeFit`. */
  generic?: true
  /** The reason leads with an answer to an expected opponent (#503); it ends in a quote. */
  answers?: true
}

const themeList = (themes: string[]) =>
  `${themes.join(' and ')} theme${themes.length > 1 ? 's' : ''}`

function themeMatchSentence({ theme, source, quote }: ThemeEvidence) {
  if (source === 'type') return `Type line matches your ${theme} theme: ${quote}.`
  // Keyword lines such as "Changeling" have no closing punctuation of their own.
  return `Text matches your ${theme} theme: “${quote}”${/[.!?…]$/.test(quote) ? '' : '.'}`
}

/**
 * Theme fit with the words that matched (#501). Matching is a text heuristic, so the copy says the
 * text matches rather than claiming the card is good in the theme.
 */
function themeFitReason(card: Card, themes: string[]): Explanation {
  const [first, ...extras] = themes
  const lead = themeEvidence(card, first)
  // The theme leads even without a quote; an extra theme's quote then follows it.
  const extra = lead ? undefined : extras.map((tag) => themeEvidence(card, tag)).find(Boolean)
  const others = extras.filter((tag) => tag !== extra?.theme)
  const sentence = [
    lead ? themeMatchSentence(lead) : `Fits your ${first} theme.`,
    ...(extra ? [themeMatchSentence(extra)] : []),
    ...(others.length ? [`Also fits your ${themeList(others)}.`] : []),
  ].join(' ')
  return { label: `${themes.join(' + ')} theme`, sentence, themeFit: true }
}

function answerList(strategies: OpposingStrategy[]) {
  return strategies.map((strategy) => opposingStrategyTerms[strategy].answers).join(' and ')
}

/**
 * Expected-opponent answers (#503) with the rules text that matched. Detection is a text heuristic,
 * so the copy says so rather than claiming the card stops the strategy.
 */
function answerReason(card: Card, strategies: OpposingStrategy[]): Explanation {
  const [first, ...others] = strategies
  const quote = opposingAnswerEvidence(card, first)!
  const also = others.length ? ` Also matches ${answerList(others)}.` : ''
  return {
    label: opposingAnswerLabel(first),
    sentence: `Heuristic text match for ${opposingStrategyTerms[first].answers}: “${quote}”${/[.!?…]$/.test(quote) ? '' : '.'}${also}`,
    answers: true,
  }
}

/** The theme first, then extra themes, as Start and the builder order them. */
const selectedThemeNames = (deps: BuilderDataDeps) =>
  [...new Set([deps.theme, ...deps.activeSubThemes])].filter(Boolean) as string[]

/** Theme first marks offers that match no selected theme tag (#560); with no theme, every offer would. */
const marksGenericPicks = (deps: BuilderDataDeps) =>
  deps.recommendationStyle === 'thematic' && selectedThemeNames(deps).length > 0

/**
 * On-theme alternatives for generic picks (#563): queued cards past the batch, then the Later list,
 * kept only when Add could take them now. Display only; ranking never sees it.
 */
function themeAlternativeFinder(deps: BuilderDataDeps, batch: Card[]) {
  if (!marksGenericPicks(deps)) return () => null
  const themes = selectedThemeNames(deps)
  const shown = new Set(batch.map(({ name }) => name))
  const board: DeckCard[] = addsToSideboard(deps) ? deps.sideboard : deps.deck
  const addable = (card: Card) =>
    !shown.has(card.name) &&
    !recommendationDataError(
      card,
      board,
      deps.commanderDetails?.colours ?? [],
      // The same Game Changer test the builder's Add applies.
      deps.excludeGameChangers || (deps.limitGameChangers && gameChangersAtLimit(deps.deck)),
      deps.powerTarget,
      deps.deck,
      deps.comboLinks,
      deps.deckFormat,
    )
  const later = setAsideCards({
    // Entries the current pool or price cap left out stay off, as they do for the queue.
    deferredCards: (deps.deferredCards ?? []).filter(
      (entry: { available?: boolean }) => entry.available !== false,
    ),
    ignoredCards: [],
    ignoredDetails: [],
    decisions: deps.decisions ?? {},
    batchNumber: deps.batchNumber,
  }).later.map(({ card }) => card)
  const pool = [
    ...deps.queue.filter(addable).map((card: Card) => ({ card, source: 'queue' as const })),
    ...later.filter(addable).map((card) => ({ card, source: 'later' as const })),
  ] satisfies { card: Card; source: AlternativeSource }[]
  return (card: Card) => findThemeAlternative(card, themes, pool)
}

// "Finneas" for "Finneas, Ace Archer"; partners join with "and".
const shortCommanderName = (commander: string) =>
  commanderNames(commander)
    .map((name) => name.split(',')[0])
    .join(' and ')

function recommendationExplainer(
  deps: BuilderDataDeps,
  deckData: ReturnType<typeof buildDeckData>,
  pickedTags: Set<string>,
) {
  const { collectionMode, collectionSets, preferenceScores, deckTargets } = deps
  const commanderName = shortCommanderName(deps.commander)
  const selectedThemes = selectedThemeNames(deps)
  const marksGeneric = marksGenericPicks(deps)
  const expected = normalizeOpposingStrategies(deps.opposingStrategies)
  const deckReason = (card: Card): Explanation | null => {
    // Theme fit leads (#501).
    const themes = selectedThemes.filter((tag) => hasTag(card, tag))
    const answered = opposingAnswers(card, expected)
    if (themes.length) {
      const reason = themeFitReason(card, themes)
      return answered.length
        ? {
            ...reason,
            sentence: `${reason.sentence} Text also reads as an answer to ${answerList(answered)}.`,
          }
        : reason
    }
    // An answer to an expected opponent is the player's own choice, so it leads next (#503).
    if (answered.length) return answerReason(card, answered)
    if (collectionMode !== 'none' && card.collectionMatch)
      return {
        label: 'From your chosen sets',
        sentence: 'Comes from a set you chose to build with.',
      }
    if (collectionMode !== 'none' && collectionSets.includes(card.set))
      return {
        label: 'Printing from your chosen sets',
        sentence: 'This printing comes from a set you chose to build with.',
      }
    const missingRole = rolesForCard(card).find(
      (role) => role !== 'lands' && deckData.analysis.counts[role] < deckTargets[role],
    )
    if (missingRole)
      return {
        label: targetLabels[missingRole],
        sentence: `Adds ${roleNouns[missingRole]} your deck needs (${deckData.analysis.counts[missingRole]} of ${deckTargets[missingRole]} so far).`,
      }
    const preference = card.tags
      .filter((tag: string) => pickedTags.has(tag) && (preferenceScores[tag] ?? 0) > 0)
      .sort((a: string, b: string) => (preferenceScores[b] ?? 0) - (preferenceScores[a] ?? 0))[0]
    if (preference)
      return {
        label: `Matches your ${preference} picks`,
        sentence: `Like the ${preference} cards you have chosen so far.`,
      }
    return null
  }
  const explainCard = (card: Card): Explanation => {
    const reason = deckReason(card)
    if (!reason) return { label: card.reason, sentence: evidenceSentence(card, commanderName) }
    if (card.source !== 'edhrec' || card.inclusion === undefined) return reason
    const share = `${deckShare(card.inclusion)} of ${commanderName} decks on EDHREC.`
    // A quoted theme match ends in a closing quote, so the share follows as its own sentence.
    return {
      ...reason,
      sentence:
        reason.themeFit || reason.answers
          ? `${reason.sentence} In ${share}`
          : reason.sentence.replace(/\.$/, `, and appears in ${share}`),
    }
  }
  const explainRecommendation = (card: Card): Explanation => {
    const explanation = explainCard(card)
    return marksGeneric && !explanation.themeFit ? { ...explanation, generic: true } : explanation
  }
  return explainRecommendation
}

// Theme favourites the queue or price cap holds back, with the evidence their copy quotes (#632).
function favouriteHoldData(
  deps: BuilderDataDeps,
  shown: Card[],
  context: ReturnType<typeof buildRecommendationContext>,
) {
  return {
    favouriteHolds: themeFavouriteHolds<Card>({
      queue: deps.queue,
      shown,
      priceCapped: deps.priceCappedFavourites ?? [],
      inDeck: new Set([...deps.deck, ...deps.sideboard].map(({ name }: DeckCard) => name)),
      context,
      cardRoles: rolesForCard,
      limit: Infinity,
    }),
    favouriteHoldCommander: shortCommanderName(deps.commander),
    favouriteHoldFacts: {
      manaSupport: context.manaSupport,
      remainingBudget: context.remainingBudget,
      maxPrice: context.maxPrice,
    },
  }
}

function buildRecommendationData(
  deps: BuilderDataDeps,
  deckData: ReturnType<typeof buildDeckData>,
) {
  const { queue } = deps
  const rawBatch = focusedRecommendations<Card>(queue, deps.focusedRole, rolesForCard).slice(0, 4)
  const synergyPair = findSynergyPair(
    rawBatch.filter((card: Card) => card.reason !== 'Land or mana'),
  )
  const pairCards = synergyPair?.cards ?? []
  const visibleBatch: Card[] = pairCards.length
    ? [...pairCards, ...rawBatch.filter((card: Card) => !pairCards.includes(card))]
    : rawBatch
  const context = buildRecommendationContext(deps, queue)
  const { pickedTags, neededRoles, roleSupply: recommendationRoleSupply } = context
  const explainRecommendation = recommendationExplainer(deps, deckData, pickedTags)
  const scoreCandidate = (card: Card) =>
    recommendationScoreBreakdown(card, { ...context, cardRoles: rolesForCard(card) })
  const blockedReplacements = new Set([
    ...(deps.ignoredCards ?? []),
    ...deps.sideboard.map((card: DeckCard) => card.name),
    ...Object.keys(deps.decisions ?? {}).filter((name) => deps.decisions[name] === 'ignore'),
  ])
  const scoreReplacements = (pool: Card[], remainingDeck: DeckCard[]) => {
    const replacementContext = buildRecommendationContext(deps, pool, remainingDeck)
    return pool
      .filter(
        (card) =>
          withinPriceCap(card, deps.maxPrice) &&
          !blockedReplacements.has(card.name) &&
          !targetError(card, remainingDeck, deps.powerTarget) &&
          !completesPair(card, remainingDeck, deps.powerTarget, deps.comboLinks) &&
          (deps.collectionMode !== 'only' ||
            card.collectionMatch ||
            deps.collectionSets.includes(card.set)) &&
          allowedByOwnership(card, deps.ownedCards, deps.ownershipMode),
      )
      .map((card) => ({
        card,
        score: recommendationScoreBreakdown(card, {
          ...replacementContext,
          cardRoles: rolesForCard(card),
        }),
      }))
  }
  const suggestFindingChanges = (findings: DeckDoctorFinding[], pool: Card[]) =>
    suggestDeckDoctorChanges({
      deckFormat: deps.deckFormat,
      deck: deps.deck,
      commanderCount: commanderNames(deps.commander).length,
      commanderColours: deps.commanderDetails?.colours ?? [],
      deckTargets: deps.deckTargets,
      theme: deps.theme,
      activeSubThemes: deps.activeSubThemes,
      dismissedSubThemes: deps.dismissedSubThemes,
      findings,
      rankedCandidates: scoreReplacements(pool, deps.deck)
        .sort((left, right) => compareRecommendationScores(left.score, right.score))
        .map(({ card, score }) => ({ card, fit: score.total })),
      // Existing deck cards have no comparable provider evidence. Use one neutral reason;
      // do not apply addition preferences (price, sets, ignores) to potential cuts.
      ratedCuts: deps.deck.slice(commanderNames(deps.commander).length).map((card: DeckCard) => ({
        card,
        fit: recommendationScoreBreakdown(
          { ...card, reason: 'Interesting new pick' },
          { ...context, cardRoles: rolesForCard(card) },
        ).total,
      })),
    })
  const scoredBatch = visibleBatch.map((card: Card) => ({ card, score: scoreCandidate(card) }))
  // Known combos an offer alone would complete; Power decides how the offer frames them (#502).
  const completions = comboCompletions(
    deps.comboLinks ?? [],
    deps.deck.map(({ name }: DeckCard) => name),
  )
  const offerCombos = (card: Card): ComboLink[] => completions.get(card.name) ?? []
  const themeAlternative = themeAlternativeFinder(deps, visibleBatch)
  return {
    ...favouriteHoldData(deps, visibleBatch, context),
    rawBatch,
    synergyPair,
    pairCards,
    visibleBatch,
    pickedTags,
    explainRecommendation,
    themeAlternative,
    neededRoles,
    recommendationRoleSupply,
    scoreCandidate,
    scoreReplacements,
    suggestFindingChanges,
    scoredBatch,
    offerCombos,
  }
}

// Before a play style is chosen the defaults are not a choice, so the summary must not read as one.
function playStyleSummary(deps: BuilderDataDeps, settingsSummary: string) {
  if (deps.awaitingPlayStyle) return 'Play style: not chosen yet'
  return deps.playStyleSkippedBatch === deps.batchNumber
    ? `Play style skipped · ${settingsSummary}`
    : settingsSummary
}

function expectedOpponentsSummary(value: unknown) {
  const expected = normalizeOpposingStrategies(value)
  return expected.length ? [`Expecting ${expected.map(opposingStrategyLabel).join(', ')}`] : []
}

function exclusionCount(
  power: PowerTarget,
  tutors: boolean,
  extraTurns: boolean,
  unreleased: boolean,
) {
  const limits = powerFilters(power ?? 'unlimited')
  return [
    limits.total !== null,
    limits.fast !== null,
    limits.denial,
    limits.turns,
    limits.pairs,
    tutors,
    extraTurns,
    unreleased,
  ].filter(Boolean).length
}
function buildSettingsSummary(deps: BuilderDataDeps) {
  const {
    recommendationStyle,
    powerTarget,
    maxPrice,
    includeCreature,
    collectionSets,
    collectionMode,
    excludeGameChangers,
    excludeTutors,
    excludeExtraTurns,
    excludeUnreleased,
  } = deps
  const recommendationStyleLabel =
    priorityLabels[recommendationStyle as keyof typeof priorityLabels]
  const powerTargetLabel = powerName(powerTarget as PowerTarget)
  const excludedRecommendations = exclusionCount(
    powerTarget,
    excludeTutors,
    excludeExtraTurns,
    excludeUnreleased,
  )
  const collectionSummary =
    collectionSets.length && collectionMode !== 'none'
      ? `${collectionMode === 'only' ? 'Only' : 'Prefer'} selected sets`
      : 'All sets'
  const ownership = activeOwnershipMode(deps.ownershipMode, deps.ownedCards)
  const settingsSummary = [
    recommendationStyleLabel,
    powerTargetLabel,
    ...(maxPrice == null ? [] : [`≤ $${maxPrice}`]),
    ...(deps.deckBudget == null
      ? []
      : [
          describeRemainingBudget(
            deps.deckBudget,
            remainingDeckBudget(deps.deckBudget, deps.deck) ?? deps.deckBudget,
          ),
        ]),
    includeCreature ? 'Creatures included' : 'Creatures optional',
    collectionSummary,
    ...expectedOpponentsSummary(deps.opposingStrategies),
    ...(ownership === 'ignore' ? [] : [ownership === 'only' ? 'Owned only' : 'Prefer owned']),
    excludedRecommendations ? `${excludedRecommendations} exclusions` : 'No exclusions',
  ].join(' · ')
  const recommendationQueryKey = JSON.stringify([
    deps.commander,
    deps.theme,
    deps.activeSubThemes,
    powerTarget,
    maxPrice,
    collectionMode,
    collectionSets,
    excludeGameChangers,
    excludeTutors,
    excludeExtraTurns,
    excludeUnreleased,
    deps.ignoredCards,
    ownership,
    deps.ownedRevision,
  ])
  return {
    recommendationSettingsSummary: playStyleSummary(deps, settingsSummary),
    recommendationQueryKey,
  }
}

export function buildBuilderData(deps: BuilderDataDeps) {
  const themeData = buildThemeData(deps)
  const collectionData = buildCollectionData(deps)
  const deckData = buildDeckData(deps)
  return {
    ...themeData,
    ...collectionData,
    ...deckData,
    ...deckDataStatus(
      deps.deck,
      deps.commander,
      deps.queue,
      deps.sideboard,
      deps.deferredCards ?? [],
      deps.deckFormat,
    ),
    ...buildRecommendationData(deps, deckData),
    ...buildSettingsSummary(deps),
  }
}
