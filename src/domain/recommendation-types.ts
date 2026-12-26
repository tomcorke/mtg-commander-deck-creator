import { type DeckFormat } from './deck-format.ts'
import type { OwnedQuantities, OwnershipMode } from './owned-cards.ts'
import type { PackageCounts, TypalCounts } from './strategy-packages.ts'
import type { CardFinish } from './card-model.ts'

export type { CardFinish, PrintingLike, ScryfallCard, ScryfallCardFace } from './card-model.ts'

export type TaggedCard = { name: string; typeLine: string; detail: string; tags: string[] }
/** A card waiting to return. `later` marks one the player chose Later for, not an undecided skip. */
export type DeferredCard<T> = {
  card: T
  eligibleBatch: number
  available?: boolean
  later?: boolean
}
export type EdhrecThemeCount = { count: number; slug: string; value: string }
export type Bracket = 'exhibition' | 'precon' | 'upgraded' | 'high' | 'unlimited'
export type PowerFilters = {
  total: number | null
  fast: number | null
  denial: boolean
  turns: boolean
  pairs: boolean
}
// Keep the original pace preference when editing individual exclusions.
export type PowerTarget = Bracket | { base: Bracket; custom: boolean; filters: PowerFilters }
export type RecommendationStyle = 'thematic' | 'fun' | 'balanced' | 'competitive'

export function normalizeRecommendationStyle(value: unknown): RecommendationStyle {
  if (value === 'thematic' || value === 'story') return 'thematic'
  if (value === 'fun') return 'fun'
  if (value === 'competitive' || value === 'optimized') return 'competitive'
  return 'balanced'
}
/** Opposing strategies the player expects to face (#503); see `opposing-strategies.ts`. */
export const opposingStrategies = [
  'graveyard',
  'artifacts',
  'tokens',
  'combo',
  'big-creatures',
  'spellslinger',
] as const
export type OpposingStrategy = (typeof opposingStrategies)[number]
/** Player-edited answer targets per strategy (#565); a missing strategy uses the default. */
export type OpposingAnswerTargets = Partial<Record<OpposingStrategy, number>>
export type CollectionMode = 'none' | 'prefer' | 'only'
export type RecommendationSource = 'edhrec' | 'scryfall'
export type BatchPlacementReason =
  'creature-slot' | 'mana-slot' | 'diversity' | 'theme-coverage' | 'focus' | 'over-budget'
export type PlacementObserver<T> = (card: T, reason: BatchPlacementReason) => void
export type CuratedCollection = { id: string; name: string; setCodes: string[] }
export const curatedCollections: CuratedCollection[] = [
  { id: 'middle-earth', name: 'Middle-earth', setCodes: ['ltr', 'ltc'] },
  { id: 'marvel', name: 'Marvel', setCodes: ['spm'] },
]
export type EdhrecEntry = {
  name: string
  tag: string
  header: string
  /** Percentage of the commander's EDHREC decks that play this card. */
  inclusion?: number
  /** EDHREC synergy: how much more often this commander's decks play it than its colours do. */
  synergy?: number
}
export type SeedEvidence = {
  name: string
  seed: string
  page: 'cards' | 'commanders'
  theme: string
  tag: string
  lift?: number
  decks?: number
}
export type RecommendationCard = {
  name: string
  layout: string
  typeLine: string
  colorIdentity?: string[]
  oracleId?: string
  commanderLegality?: string
  brawlLegality?: string
  manaValueKnown?: boolean
  gameChanger?: boolean
  dataStatus?: 'pending' | 'unavailable'
  dataWarnings?: string[]
  manaCost: string
  manaValue: number
  detail: string
  producedMana: string[]
  faces: { typeLine: string; manaCost: string; detail?: string }[]
  power?: string
  toughness?: string
  reason: string
  // Times the card was shown and left undecided; lowers its rank and delays its return.
  undecidedSkips?: number
  source?: RecommendationSource
  localIndexSnapshot?: boolean
  seedEvidence?: SeedEvidence[]
  inclusion?: number
  synergy?: number
  image: string
  backImage?: string
  set: string
  setName?: string
  collectorNumber: string
  scryfallUri?: string
  printsUri: string
  price?: string
  priceUri?: string
  finish?: CardFinish
  foilType?: string
  tags: string[]
  collectionMatch?: boolean
}
export type RecommendationOptions = {
  deckFormat?: DeckFormat
  includeCreature: boolean
  excludeGameChangers: boolean
  excludeTutors: boolean
  excludeExtraTurns: boolean
  excludeUnreleased: boolean
  powerTarget: PowerTarget
  maxPrice?: number | null
  /** ISO date for release checks; omitted means the current date. */
  today?: string
}
export const recommendedScoreThreshold = 45
export const recommendationScoreFactorMaximums = Object.freeze({
  evidence: 20,
  theme: 10,
  subThemes: 8,
  collection: 12,
  deckFit: 10,
  preferences: 10,
  deckNeeds: 30,
  manaFitPenalty: 10,
  popularityPenalty: 15,
  powerFitPenalty: 8,
  package: 8,
  opposingAnswers: 10,
  combo: 10,
} as const)
export type RecommendationScoreCard = Pick<RecommendationCard, 'reason' | 'tags'> &
  Partial<
    Pick<
      RecommendationCard,
      | 'name'
      | 'set'
      | 'collectionMatch'
      | 'typeLine'
      | 'manaCost'
      | 'manaValue'
      | 'manaValueKnown'
      | 'synergy'
      | 'inclusion'
      | 'detail'
      | 'localIndexSnapshot'
    >
  >
export type ManaSupport = {
  landCount: number
  rampCount: number
  landTarget: number
  rampTarget: number
  averageManaValue: number
  producedMana: Record<string, number>
}
export type RecommendationScoreContext = {
  functionalRoleCounts?: import('../deck-analysis.ts').DeckTargets
  functionalRoleTargets?: import('../deck-analysis.ts').DeckTargets
  focusedRole?: string | null
  theme: string
  activeSubThemes: string[]
  pickedTags: Set<string>
  /** How many deck cards (excluding commanders) carry each tag; drives diminishing returns. */
  tagCounts?: Record<string, number>
  /** Enabler, payoff and protection counts for each active strategy package. */
  packageCounts?: PackageCounts
  /** Members and payoffs of each creature-type theme in the deck (#379). */
  typalCounts?: TypalCounts
  preferenceScores: Record<string, number>
  neededRoles: Set<string>
  cardRoles: string[]
  /** Share of each role need the card meets (default 1); see `roleCredit`. */
  cardRoleCredit?: Partial<Record<string, number>>
  recommendationStyle?: RecommendationStyle
  powerTarget?: PowerTarget
  collectionSets?: string[]
  collectionMode?: CollectionMode
  roleBoosts?: Record<string, number>
  roleSupply?: Record<string, number>
  batchNumber?: number
  manaSupport?: ManaSupport
  maxPrice?: number | null
  /** Deck budget left after the main deck; null or undefined without a budget. */
  remainingBudget?: number | null
  ownedCards?: OwnedQuantities
  ownershipMode?: OwnershipMode
  /** Strategies the player expects to face; cards that answer them score higher (#503). */
  opposingStrategies?: OpposingStrategy[]
  /** Main-deck answers already counted for each selected strategy. */
  opposingAnswerCounts?: Partial<Record<OpposingStrategy, number>>
  /** Edited answer targets (#565); each strategy's boost eases at its own target. */
  opposingAnswerTargets?: OpposingAnswerTargets
  /** Known combos each card would complete on its own; High-Power and Unlimited score them (#502). */
  comboCompletions?: ReadonlyMap<string, ComboCompletionCount>
}
/** How many combos a card would complete, and how many of those end the game (#569). */
export type ComboCompletionCount = { total: number; wins: number }
export type RecommendationScoreBreakdown = {
  total: number
  evidence: number
  theme: number
  subThemes: number
  collection: number
  deckFit: number
  preferences: number
  deckNeeds: number
  manaFitPenalty: number
  popularityPenalty: number
  powerFitPenalty: number
  package: number
  opposingAnswers: number
  combo: number
}
