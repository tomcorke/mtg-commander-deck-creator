import { openPower } from './brackets.ts'
import {
  analyseDeck,
  defaultDeckTargets,
  deckRoleBoosts,
  rolesForCard,
  targetKeys,
} from '../deck-analysis.ts'
import type { BuilderState } from './builder-state.ts'
import type { Card, DeckCard } from './card-model.ts'
import { commanderNames } from './commander-catalog.ts'
import { countRoleSupply } from './recommendation-queue.ts'
import { manaSupportFromAnalysis } from './recommendation-scoring.ts'
import { packageCounts, typalCounts } from './strategy-packages.ts'
import type { ComboCompletionCount, RecommendationScoreContext } from './recommendation-types.ts'
import { remainingDeckBudget } from './deck-price.ts'
import {
  normalizeOpposingAnswerTargets,
  normalizeOpposingStrategies,
  opposingAnswerCounts,
} from './opposing-strategies.ts'
import { comboCompletions, type ComboLink } from './combo-index.ts'

// All recommendation surfaces use the same deck, preference, and candidate-supply signals.
export function buildRecommendationContext(
  settings: Partial<
    Pick<
      BuilderState,
      | 'commander'
      | 'deck'
      | 'deckTargets'
      | 'theme'
      | 'activeSubThemes'
      | 'preferenceScores'
      | 'recommendationStyle'
      | 'powerTarget'
      | 'collectionSets'
      | 'collectionMode'
      | 'batchNumber'
      | 'maxPrice'
      | 'deckBudget'
      | 'ownedCards'
      | 'ownershipMode'
      | 'opposingStrategies'
      | 'opposingAnswerTargets'
      | 'comboLinks'
    >
  > & { prioritizeDeckHealth?: boolean; focusedRole?: string | null } & Record<string, unknown>,
  candidates: Card[],
  deck: DeckCard[] = settings.deck ?? [],
): RecommendationScoreContext {
  const analysis = analyseDeck(deck)
  const targets = settings.deckTargets ?? defaultDeckTargets
  const roleBoosts: Record<string, number> = settings.prioritizeDeckHealth
    ? deckRoleBoosts(deck.length, analysis.counts, targets)
    : {}
  const tagCounts: Record<string, number> = {}
  for (const { tags } of deck.slice(commanderNames(settings.commander ?? '').length))
    for (const tag of tags) tagCounts[tag] = (tagCounts[tag] ?? 0) + 1
  const opposingStrategies = normalizeOpposingStrategies(settings.opposingStrategies)
  return {
    functionalRoleCounts: analysis.counts,
    functionalRoleTargets: targets,
    focusedRole: settings.focusedRole,
    theme: settings.theme ?? '',
    activeSubThemes: settings.activeSubThemes ?? [],
    pickedTags: new Set([
      ...deck.slice(commanderNames(settings.commander ?? '').length).flatMap(({ tags }) => tags),
      ...Object.entries(settings.preferenceScores ?? {})
        .filter(([, score]) => score > 0)
        .map(([tag]) => tag),
    ]),
    tagCounts,
    packageCounts: packageCounts(deck, [settings.theme ?? '', ...(settings.activeSubThemes ?? [])]),
    typalCounts: typalCounts(deck, [settings.theme ?? '', ...(settings.activeSubThemes ?? [])]),
    preferenceScores: settings.preferenceScores ?? {},
    neededRoles: new Set(targetKeys.filter((role) => (roleBoosts[role] ?? 0) > 0)),
    cardRoles: [],
    recommendationStyle: settings.recommendationStyle,
    powerTarget: settings.powerTarget,
    collectionSets: settings.collectionSets,
    collectionMode: settings.collectionMode,
    roleBoosts,
    roleSupply: countRoleSupply(targetKeys, candidates, rolesForCard),
    batchNumber: settings.batchNumber,
    manaSupport: manaSupportFromAnalysis(analysis, targets),
    maxPrice: settings.maxPrice as number | null | undefined,
    remainingBudget: remainingDeckBudget(settings.deckBudget as number | null | undefined, deck),
    ownedCards: settings.ownedCards,
    ownershipMode: settings.ownershipMode,
    opposingStrategies,
    opposingAnswerCounts: opposingAnswerCounts(deck, opposingStrategies),
    opposingAnswerTargets: normalizeOpposingAnswerTargets(settings.opposingAnswerTargets),
    ...(openPower(settings.powerTarget) &&
      settings.comboLinks?.length && {
        comboCompletions: comboCounts(settings.comboLinks, [
          ...deck.map(({ name }) => name),
          // A fresh build ranks its first batch before the commanders join the deck.
          ...commanderNames(settings.commander ?? ''),
        ]),
      }),
  }
}

function comboCounts(links: ComboLink[], deckNames: string[]) {
  const counts = new Map<string, ComboCompletionCount>()
  for (const [name, completed] of comboCompletions(links, deckNames))
    counts.set(name, {
      total: completed.length,
      wins: completed.filter(({ wins }) => wins).length,
    })
  return counts
}
