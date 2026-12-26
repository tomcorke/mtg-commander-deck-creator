import { commanderScope } from '../domain/deck-format.ts'
import { builderAction, type AppActionContext } from './builder-action.ts'
import { deckCommanders, landFillCandidates, selectedThemes } from '../domain/bulk-add.ts'
import { landSearchReason } from '../domain/land-plan.ts'
export { landSearchReason } from '../domain/land-plan.ts'
import { gameChangersAtLimit } from '../domain/play-style.ts'
import {
  deckLandRoles,
  deckLandRoleMatches,
  detectLandRoles,
  type LandRole,
} from '../domain/land-roles.ts'
import { focusedRecommendations } from '../domain/recommendation-tuning.ts'
import { analyseDeck, defaultDeckTargets, rolesForCard, type TargetKey } from '../deck-analysis.ts'
import { ScryfallRateLimitError } from '../adapters/scryfall.ts'
import {
  mergeLocalAndLiveCards,
  type LocalCardQuery,
  type LocalIndexStatus,
} from '../adapters/local-card-index.ts'
import { deckJob } from './deck-job.ts'
import { activeOwnershipMode, orderByOwnership, ownedCardReason } from '../domain/owned-cards.ts'
import { currentCardData } from '../domain/current-card-data.ts'
import { roleSearchTags } from '../domain/card-search.ts'
import { resetSignatureContext } from './signature-actions.ts'
import {
  commanderMechanicThemes,
  commanderNames,
  themeSearchTerm,
  themeSearchTerms,
} from '../domain/commander-catalog.ts'
import { defaultFinish, printingOptions } from '../domain/printing.ts'
import {
  buildEdhrecRecommendations,
  commanderThemes,
  excludedByOptions,
  parseEdhrecEntries,
  releasedBy,
  type CollectionMode,
  type BuilderProgress,
  type ScryfallCard,
} from '../recommendations.ts'
import {
  toDeckCard,
  type DeckCard,
  edhrecSlug,
  scryfallImage,
  toCard,
  type Card,
  type CommanderCard,
} from '../domain/card-model.ts'

import {
  fallbackPool,
  mergeCollectionCandidates,
  mergeRecommendationCandidates,
  recommend,
  prepareCandidates,
  type CandidateSnapshots,
  type RawCandidate,
} from '../domain/recommender.ts'
import {
  cardConstructionError,
  commanderConstructionError,
} from '../domain/commander-construction.ts'

/** Queue progress carried across a settings change that re-fetches the candidate pool. */
export type RecommendationProgress = BuilderProgress

import { builderPoolKey as recommendationPoolKey } from '../domain/builder-settings.ts'
import { reachableComboLinks, type ComboIndex, type ComboLink } from '../domain/combo-index.ts'
export { builderPoolKey as recommendationPoolKey } from '../domain/builder-settings.ts'

export type { AppActionContext } from './builder-action.ts'

export { mergeRecommendationCandidates }

/** App heuristic: widen a role with fewer than three eligible lands. */
export const landSearchThreshold = 3
export const landSearchRoleLimit = landSearchThreshold * 3
// Big mana's detector also takes any coloured run of three or more symbols ("{B}{B}{B}{B}",
// "{W}{U}{B}{R}{G}"); a three-symbol run of one colour finds most of them.
const bigManaSearchTerms = [
  'for each',
  'an amount of mana',
  'add x mana',
  'add three',
  'add four',
  'add five',
  'add six',
  'depletion counter',
  'storage counter',
  ...['W', 'U', 'B', 'R', 'G'].map((colour) => `{${colour}}`.repeat(3)),
  '{W}{U}{B}{R}{G}',
]
const landSearchTerms: Record<LandRole, string> = {
  fixing: '(o:"any color" or o:"search your library" or o:"add {")',
  utility: '(o:draw or o:scry or o:surveil or o:token or o:counter)',
  'creature-land': '(o:"becomes a" or o:"becomes an")',
  flexible: '(is:mdfc or o:cycling or o:channel)',
  'land-synergy':
    '(o:"search your library" or o:"return a land" or o:"land card" or t:gate or t:desert or t:locus)',
  theme: '(o:creature or o:artifact or o:graveyard or o:counter or o:spell or t:snow)',
  interaction: '(o:destroy or o:exile or o:damage or o:"can’t" or o:"can\'t")',
  'colourless-utility': 'o:"{C}"',
  'big-mana': `(${bigManaSearchTerms.map((term) => `o:"${term}"`).join(' or ')})`,
}
// Shared per adapter function: concurrent/repeated fills reuse successful and empty lookups.
const landSearchCache = new WeakMap<object, Map<string, Promise<Card[]>>>()

export async function landSearchCandidates(deps: AppActionContext): Promise<Card[]> {
  if (typeof deps.searchCards !== 'function') return []
  const identity: string[] = deps.commanderDetails?.colours ?? []
  const roles = deckLandRoles({
    identity,
    deck: deps.deck,
    commanders: deckCommanders(deps),
    themes: selectedThemes(deps),
  })
  const eligible = (queue: Card[], includeLater = false) =>
    landFillCandidates(
      { ...deps, queue, deferredCards: includeLater ? deps.deferredCards : [] },
      identity,
      Boolean(
        deps.excludeGameChangers || (deps.limitGameChangers && gameChangersAtLimit(deps.deck)),
      ),
    )
  const offered = eligible(deps.queue, true)
  let cache = landSearchCache.get(deps.searchCards)
  if (!cache) {
    cache = new Map()
    landSearchCache.set(deps.searchCards, cache)
  }
  const found: Card[] = []
  for (const role of roles.filter(({ weight }) => weight > 0)) {
    if (
      offered.filter((card) =>
        deckLandRoleMatches(detectLandRoles(card, identity), roles).some(
          (match) => match.role === role.role,
        ),
      ).length >= landSearchThreshold
    )
      continue
    const sets =
      deps.collectionMode === 'only' && deps.collectionSets.length
        ? ` (${deps.collectionSets.map((set: string) => `set:${set}`).join(' or ')})`
        : ''
    const query = `id<=${identity.join('').toLowerCase() || 'c'} legal:${deps.deckFormat ?? 'commander'} t:land ${landSearchTerms[role.role]}${sets}`
    const key = JSON.stringify([
      query,
      deps.excludeGameChangers,
      deps.excludeTutors,
      deps.excludeExtraTurns,
      deps.excludeUnreleased,
      deps.powerTarget,
      deps.today,
    ])
    let pending = cache.get(key)
    if (!pending) {
      pending = localAndLiveCandidates(
        {
          ...deps,
          pendingLocal: undefined,
          fetchLocalCards: undefined,
          localCardsIfReady: undefined,
        },
        { colours: identity, roles: ['lands'] },
        query,
        landSearchReason,
        true,
      ).catch(() => {
        cache.delete(key)
        return []
      })
      cache.set(key, pending)
    }
    const cards = await pending
    found.push(
      ...eligible(cards.filter((card) => !offered.some((other) => other.name === card.name)))
        .filter((card) =>
          deckLandRoleMatches(detectLandRoles(card, identity), roles).some(
            (match) => match.role === role.role,
          ),
        )
        .slice(0, landSearchRoleLimit),
    )
  }
  return found.filter((card, i) => found.findIndex((other) => other.name === card.name) === i)
}

/** Only write into the captured deck state; late searches never change a different deck. */
export async function loadLandSearchCandidates(deps: AppActionContext) {
  const job = deckJob(deps)
  const before = deps.getBuilderState()
  const cards = await landSearchCandidates(deps)
  const current = deps.getBuilderState()
  if (
    !job.isCurrent() ||
    current.deck !== before.deck ||
    current.commander !== before.commander ||
    recommendationPoolKey(current) !== recommendationPoolKey(before) ||
    !cards.length
  )
    return
  const existing = new Set(
    [...current.queue, ...current.deferredCards.map(({ card }) => card)].map(({ name }) => name),
  )
  const additions = landFillCandidates(
    { ...current, queue: cards, deferredCards: [] },
    current.commanderDetails?.colours ?? [],
    current.excludeGameChangers,
  ).filter(({ name }) => !existing.has(name))
  if (additions.length)
    builderAction(deps, { type: 'data', changes: { queue: [...current.queue, ...additions] } })
}

export async function fallbackRecommendations(deps: AppActionContext, identityColours: string[]) {
  const { excludeGameChangers, excludeUnreleased, includeCreature } = deps
  const identity = identityColours.join('').toLowerCase() || 'c'
  const bracketFilters = [
    excludeGameChangers && '-is:gamechanger',
    excludeUnreleased && releasedBy(deps.today),
  ]
    .filter(Boolean)
    .join(' ')
  const baseQuery = `id<=${identity} legal:${deps.deckFormat ?? 'commander'} ${bracketFilters}`
  const [mainCards, manaCards] = await Promise.all([
    localAndLiveCandidates(
      deps,
      {
        colours: identityColours,
        themes: [deps.theme, ...(deps.activeSubThemes ?? [])].filter(Boolean),
        roles: ['draw', 'removal', 'wipes'],
      },
      `${baseQuery} -t:land -o:"add {"`,
      'Popular inclusion',
    ),
    localAndLiveCandidates(
      deps,
      { colours: identityColours, roles: ['lands', 'ramp'] },
      `${baseQuery} (t:land or o:"add {")`,
      'Land or mana',
    ),
  ])
  if (deps.candidateSnapshots)
    deps.candidateSnapshots.fallback = {
      main: { cards: mainCards.map((card) => deps.candidateRecords.get(card)) },
      mana: { cards: manaCards.map((card) => deps.candidateRecords.get(card)) },
    }
  return fallbackPool(mainCards, manaCards, includeCreature, recommendationPoolKey(deps))
}

export async function fetchRecommendationCollectionCards(
  deps: AppActionContext,
  identityColours: string[],
  selectedSets: string[],
) {
  const {
    excludeGameChangers,
    excludeTutors,
    excludeExtraTurns,
    excludeUnreleased,
    powerTarget,
    fetchCollection,
  } = deps
  const cards = await fetchCollection(identityColours, selectedSets, {
    deckFormat: deps.deckFormat,
    excludeGameChangers,
    excludeTutors,
    excludeExtraTurns,
    excludeUnreleased,
    today: deps.today,
  })
  return cards.filter(
    (card: ScryfallCard) =>
      !excludedByOptions(card, {
        deckFormat: deps.deckFormat,
        excludeGameChangers,
        excludeTutors,
        excludeExtraTurns,
        excludeUnreleased,
        powerTarget,
        today: deps.today,
      }),
  )
}

export async function collectionRecommendations(
  deps: AppActionContext,
  identityColours: string[],
  selectedSets: string[],
) {
  const { setCollectionState, setCollectionError, setCollectionPoolSize } = deps
  if (!selectedSets.length) return []
  setCollectionState('loading')
  setCollectionError('')
  try {
    const unique = await fetchRecommendationCollectionCards(deps, identityColours, selectedSets)
    setCollectionPoolSize(unique.length)
    setCollectionState('idle')
    const prepared = prepareCandidates(
      {
        collection: {
          cards: unique.map((card: ScryfallCard) => ({
            card,
            reason: 'Collection match',
            collectionMatch: true,
          })),
        },
      },
      {
        ...deps,
        identity: identityColours,
        collectionMode: 'only',
        collectionSets: selectedSets,
        seed: recommendationPoolKey(deps),
        today: deps.today,
      },
    )
    if (prepared.error) throw new Error(prepared.error)
    return prepared.pool
  } catch (error) {
    setCollectionState('error')
    setCollectionError(error instanceof Error ? error.message : 'Collection unavailable')
    throw error
  }
}

/** Bounded so a long-stale index costs at most this many release-ordered pages (175 cards each). */
export const RECENT_CARD_PAGES = 4

/** Stale or unchecked snapshots add release-ordered live pages so new cards stay visible. */
async function recentLiveCards(deps: AppActionContext, liveQuery: string): Promise<ScryfallCard[]> {
  const status: LocalIndexStatus | undefined = deps.localCardIndexStatus?.()
  if (
    !liveQuery ||
    !status?.bulkUpdatedAt ||
    (status.state !== 'stale' && status.state !== 'unchecked')
  )
    return []
  try {
    // ponytail: newest RECENT_CARD_PAGES pages only; older new cards wait for an index refresh.
    return await deps.searchCards(
      `${liveQuery} date>=${status.bulkUpdatedAt.slice(0, 10)}`,
      undefined,
      'released',
      RECENT_CARD_PAGES,
    )
  } catch (error) {
    if (error instanceof ScryfallRateLimitError) throw error
    return []
  }
}

function toLocalAndLiveCards(
  deps: AppActionContext,
  localCards: ScryfallCard[],
  liveCards: ScryfallCard[],
  reason: string,
) {
  const current = new Set(liveCards)
  return mergeLocalAndLiveCards(localCards, liveCards)
    .filter(
      (card) =>
        !excludedByOptions(card, {
          deckFormat: deps.deckFormat,
          excludeGameChangers: deps.excludeGameChangers,
          excludeTutors: deps.excludeTutors,
          excludeExtraTurns: deps.excludeExtraTurns,
          excludeUnreleased: deps.excludeUnreleased,
          powerTarget: deps.powerTarget,
          today: deps.today,
        }),
    )
    .map((card) => {
      const raw = {
        card,
        reason: current.has(card) ? reason : 'Local card match',
        localIndexSnapshot: !current.has(card),
      }
      const converted = { ...toCard(card, raw.reason), localIndexSnapshot: raw.localIndexSnapshot }
      deps.candidateRecords?.set(converted, raw)
      return converted
    })
}

type PendingLocalQuery = { query: LocalCardQuery; roleGap: boolean }

/** Optional local data never holds the live pool build; late results wait for a batch boundary. */
async function localAndLiveCandidates(
  deps: AppActionContext,
  query: LocalCardQuery,
  liveQuery: string,
  reason: string,
  bounded = false,
): Promise<Card[]> {
  const search = () => deps.searchCards(liveQuery, undefined, 'edhrec', bounded ? 1 : undefined)
  // The optional local index contains only Commander cards and no Brawl legality.
  if (deps.deckFormat === 'brawl') return toLocalAndLiveCards(deps, [], await search(), reason)
  const pending: PendingLocalQuery[] | undefined = deps.pendingLocal
  const ready = pending && deps.localCardsIfReady ? deps.localCardsIfReady(query) : undefined
  if (pending && deps.localCardsIfReady && !ready)
    pending.push({ query, roleGap: reason === 'Fills a role gap' })
  const [local, live] = await Promise.allSettled([
    pending && deps.localCardsIfReady
      ? Promise.resolve(ready ?? [])
      : (deps.fetchLocalCards?.(query) ?? Promise.resolve([])),
    liveQuery ? search() : Promise.resolve([]),
  ])
  const localCards = local.status === 'fulfilled' ? local.value : []
  if (live.status === 'rejected' && live.reason instanceof ScryfallRateLimitError) throw live.reason
  const recent = bounded ? [] : await recentLiveCards(deps, liveQuery)
  if (live.status === 'rejected' && !localCards.length && !recent.length) throw live.reason
  const liveCards = mergeLocalAndLiveCards(live.status === 'fulfilled' ? live.value : [], recent)
  return toLocalAndLiveCards(deps, localCards, liveCards, reason)
}

export async function themeRecommendations(
  deps: AppActionContext,
  identityColours: string[],
  themes: string[],
) {
  const { excludeGameChangers, excludeUnreleased } = deps
  const terms = [...new Set(themes.map(themeSearchTerm).filter(Boolean))]
  if (!themes.some(Boolean)) return []
  const identity = identityColours.join('').toLowerCase() || 'c'
  const bracketFilters = [
    excludeGameChangers && '-is:gamechanger',
    excludeUnreleased && releasedBy(deps.today),
  ]
    .filter(Boolean)
    .join(' ')
  const query = `id<=${identity} legal:${deps.deckFormat ?? 'commander'} (${terms.join(' or ')}) ${bracketFilters}`
  return localAndLiveCandidates(
    deps,
    { colours: identityColours, themes },
    terms.length ? query : '',
    'Interesting new pick',
  )
}

const roleGapLimit = 10

/**
 * Roles the deck is short on that the offered pool can't cover (fewer than twice the shortfall).
 * Only live candidates count, so local snapshot breadth never skips the live Tagger search (#154).
 */
export function uncoveredRoleGaps(
  deck: DeckCard[],
  targets: Record<string, number>,
  offered: Card[],
) {
  const { counts } = analyseDeck(deck)
  return (Object.keys(roleSearchTags) as TargetKey[]).flatMap((role) => {
    const shortfall = Math.max(0, (targets[role] ?? 0) - counts[role])
    const supply = offered.filter(
      (card) => !card.localIndexSnapshot && rolesForCard(card).includes(role),
    ).length
    return shortfall > 0 && supply < shortfall * 2 ? [role] : []
  })
}

/**
 * Bounded retrieval for role gaps: one Scryfall search for the uncovered roles, keeping at most
 * ten new cards per role, so missing cards can enter the pool when EDHREC lists are thin.
 */
export async function roleGapRecommendations(
  deps: AppActionContext,
  identityColours: string[],
  roles: string[],
  offered: Card[],
) {
  if (!roles.length) return []
  const { excludeGameChangers, excludeUnreleased } = deps
  const identity = identityColours.join('').toLowerCase() || 'c'
  const bracketFilters = [
    excludeGameChangers && '-is:gamechanger',
    excludeUnreleased && releasedBy(deps.today),
  ]
    .filter(Boolean)
    .join(' ')
  const tags = roles.map((role) => roleSearchTags[role]).join(' or ')
  const query = `id<=${identity} legal:${deps.deckFormat ?? 'commander'} -t:land (${tags}) ${bracketFilters}`
  const cards = await localAndLiveCandidates(
    deps,
    { colours: identityColours, roles },
    query,
    'Fills a role gap',
  )
  const owned = new Set([
    ...offered.filter((card) => !card.localIndexSnapshot).map(({ name }) => name),
    ...[...(deps.deck ?? []), ...(deps.sideboard ?? [])].map(({ name }) => name),
    ...(deps.ignoredCards ?? []),
  ])
  const taken = Object.fromEntries(roles.map((role) => [role, 0]))
  return cards
    .filter((card) => !owned.has(card.name))
    .filter((card) => {
      const role = rolesForCard(card).find((key) => (taken[key] ?? roleGapLimit) < roleGapLimit)
      if (!role) return false
      taken[role] += 1
      return true
    })
}

const mechanicLimit = 10

/**
 * One bounded search for cards that share the commanders' own mechanics (#134), so cards EDHREC
 * has little data on can still enter a working pool. The deck's chosen theme is searched separately.
 */
export async function mechanicRecommendations(
  deps: AppActionContext,
  identityColours: string[],
  commanders: ScryfallCard[],
  offered: Card[],
) {
  const oracle = commanders
    .flatMap((commander) => [
      commander.oracle_text ?? '',
      ...(commander.card_faces ?? []).map((face) => face.oracle_text ?? ''),
    ])
    .join('\n')
  // ponytail: first three matching curated themes; widen if commanders with many mechanics underfill.
  const themes = commanderMechanicThemes(oracle)
    .filter((theme) => theme !== deps.theme)
    .slice(0, 3)
  if (!themes.length) return []
  const { excludeGameChangers, excludeUnreleased } = deps
  const identity = identityColours.join('').toLowerCase() || 'c'
  const bracketFilters = [
    excludeGameChangers && '-is:gamechanger',
    excludeUnreleased && releasedBy(deps.today),
  ]
    .filter(Boolean)
    .join(' ')
  const terms = themes.map((theme) => `(${themeSearchTerms[theme]})`).join(' or ')
  const query = `id<=${identity} legal:${deps.deckFormat ?? 'commander'} -t:land (${terms}) ${bracketFilters}`
  // Live only: preserve the bounded commander-mechanic search.
  const cards = await localAndLiveCandidates(
    { ...deps, fetchLocalCards: undefined, localCardsIfReady: undefined },
    { colours: identityColours, themes },
    query,
    'Matches commander text',
  )
  const owned = new Set([
    ...offered.filter((card) => !card.localIndexSnapshot).map(({ name }) => name),
    ...commanders.map(({ name }) => name),
    ...[...(deps.deck ?? []), ...(deps.sideboard ?? [])].map(({ name }) => name),
    ...(deps.ignoredCards ?? []),
  ])
  return cards.filter((card) => !owned.has(card.name)).slice(0, mechanicLimit)
}

export async function edhrecRecommendations(
  deps: AppActionContext,
  slug: string,
  identityColours: string[],
  excludedNames: string[] = [],
) {
  const {
    fetchEdhrec,
    includeCreature,
    excludeGameChangers,
    excludeTutors,
    excludeExtraTurns,
    excludeUnreleased,
    powerTarget,
    fetchCards,
  } = deps
  const result = await fetchEdhrec(slug)
  builderAction(deps, {
    type: 'data',
    changes: { commanderSubThemes: commanderThemes(result.tag_counts ?? []) },
  })
  const lists = result.container?.json_dict?.cardlists ?? []
  const allEntries = parseEdhrecEntries(lists)
  if (!allEntries.length) throw new Error('No EDHREC cards')
  const excluded = new Set(excludedNames.map((name) => name.toLowerCase()))
  const entries = allEntries.filter(({ name }) => !excluded.has(name.toLowerCase()))
  const responseCards: ScryfallCard[] = await fetchCards(entries.map(({ name }) => ({ name })))
  const identity = new Set(identityColours)
  const legalIdentityCards = responseCards.filter(({ color_identity }) =>
    color_identity?.every((colour) => identity.has(colour)),
  )
  if (deps.candidateSnapshots)
    deps.candidateSnapshots.edhrec = { entries, cards: legalIdentityCards }
  return buildEdhrecRecommendations(entries, legalIdentityCards, {
    deckFormat: deps.deckFormat,
    includeCreature,
    excludeGameChangers,
    excludeTutors,
    excludeExtraTurns,
    excludeUnreleased,
    powerTarget,
    today: deps.today,
  })
}

export async function loadCommanderCards(deps: AppActionContext, chosen: string) {
  const { fetchCard, fetchPrintings } = deps
  const commanders = await Promise.all(
    commanderNames(chosen).map((name) => fetchCard(name) as Promise<CommanderCard>),
  )
  const error = commanderConstructionError(commanders.map(toDeckCard), deps.deckFormat)
  if (error) throw new Error(error)
  const images = commanders.flatMap(
    (card) => card.image_uris?.normal ?? card.card_faces?.[0]?.image_uris?.normal ?? [],
  )
  const art = commanders.flatMap(
    (card) => card.image_uris?.art_crop ?? card.card_faces?.[0]?.image_uris?.art_crop ?? [],
  )
  const identityColours = [...new Set(commanders.flatMap((card) => card.color_identity))]
  const printings = await Promise.all(
    commanders.map(async (card) => {
      const finish = defaultFinish(card.finishes)
      const primary = printingOptions([card]).find((printing) => printing.finish === finish) ?? {
        image: scryfallImage(card),
        set: card.set,
        collectorNumber: card.collector_number,
        finish,
      }
      const alternatives = printingOptions(await fetchPrintings(card.prints_search_uri))
      return [
        primary,
        ...alternatives.filter(
          (printing) => printing.image !== primary.image || printing.finish !== primary.finish,
        ),
      ]
    }),
  )
  return { commanders, images, art, identityColours, printings }
}

export function resetRecommendationState(
  deps: AppActionContext,
  preserveDeck: boolean,
  progress?: RecommendationProgress,
  commander = deps.commander,
) {
  const activeCollectionSets = preserveDeck ? deps.collectionSets : []
  const activeCollectionMode = preserveDeck ? deps.collectionMode : 'none'
  resetSignatureContext(deps)
  const identity = deps.getBuilderState()
  builderAction(deps, {
    type: 'beginRecommendations',
    deckFormat: deps.deckFormat,
    commander,
    preserveDeck,
    progress,
    extraCreatureTypes: deps.extraCreatureTypes ?? [],
    today: deps.buildIdentity?.today ?? identity.today,
    signatureDeckKey: deps.buildIdentity?.id ?? identity.signatureDeckKey,
  })
  // A settings refresh keeps the current builder workflow and its pending choices open.
  if (!progress) deps.navigateView('builder', null, deps.activeModal !== null)
  deps.setBatchAnnouncement('')
  if (!preserveDeck) {
    deps.setDeckDoctorError('')
    deps.setCollectionSearch('')
    deps.setCollectionPoolSize(null)
    deps.setShowCollectionBrowser(false)
  }
  deps.setLimitedRecommendations(false)
  deps.setCollectionState('idle')
  deps.setCollectionError('')
  deps.setRecommendationLoadingStep('commander')
  deps.setRecommendationLoadingTitle(
    preserveDeck ? 'Updating recommendations' : 'Building your first batch',
  )
  deps.setRecommendationState('loading')
  return { activeCollectionSets, activeCollectionMode }
}

export function addCommanderCards(deps: AppActionContext, loaded: any, preserveDeck: boolean) {
  const { commanders, images, art, identityColours, printings } = loaded
  if (
    preserveDeck &&
    deps.commanderDetails &&
    commanders.every((card: CommanderCard, index: number) => deps.deck[index]?.name === card.name)
  )
    builderAction(deps, {
      type: 'data',
      changes: { commanderDetails: { ...deps.commanderDetails, colours: identityColours } },
    })
  else if (images.length)
    builderAction(deps, {
      type: 'data',
      changes: {
        commanderDetails: {
          images,
          art,
          colours: identityColours,
          printings,
          selections: commanders.map(() => 0),
        },
      },
    })
  if (
    preserveDeck &&
    commanders.every((card: CommanderCard, index: number) => deps.deck[index]?.name === card.name)
  ) {
    builderAction(deps, (builder) => ({
      type: 'data',
      changes: {
        deck: builder.deck.map((card, index) =>
          index < commanders.length ? currentCardData(card, commanders[index]) : card,
        ),
      },
    }))
  } else if (!preserveDeck) {
    builderAction(deps, {
      type: 'data',
      changes: {
        deck: commanders.map((card: CommanderCard, index: number) => ({
          ...toDeckCard(card),
          printings: printings[index],
          printing: 0,
          finish: printings[index][0].finish,
          foilType: printings[index][0].foilType,
        })),
      },
    })
  }
}

async function coreRecommendations(
  deps: AppActionContext,
  commanders: CommanderCard[],
  identityColours: string[],
  preserveDeck: boolean,
) {
  const { setLimitedRecommendations, theme, activeSubThemes } = deps
  const snapshots: CandidateSnapshots = {}
  const records = new Map<Card, RawCandidate>()
  deps = { ...deps, candidateSnapshots: snapshots, candidateRecords: records }
  let offeredCards: Card[]
  try {
    const slug = commanders
      .map((commander) => edhrecSlug(commander.related_uris?.edhrec, commander.name))
      .join('-')
    const excludedNames = [
      ...commanders.map(({ name }) => name),
      ...(preserveDeck
        ? [...deps.deck, ...deps.sideboard].map(({ name }) => name).concat(deps.ignoredCards ?? [])
        : []),
    ]
    offeredCards = await edhrecRecommendations(deps, slug, identityColours, excludedNames)
    offeredCards = offeredCards.filter(
      (card) => !cardConstructionError(card, [], identityColours, deps.deckFormat),
    )
    if (offeredCards.length < 4) throw new Error('Too few EDHREC cards')
  } catch (error) {
    if (error instanceof ScryfallRateLimitError) throw error
    snapshots.edhrec ??= { error: String(error) }
    offeredCards = await fallbackRecommendations(deps, identityColours)
    setLimitedRecommendations(true)
  }
  try {
    const themeCards = await themeRecommendations(deps, identityColours, [
      theme,
      ...(preserveDeck ? activeSubThemes : []),
    ])
    snapshots.theme = { cards: themeCards.map((card) => records.get(card)!) }
    offeredCards = mergeRecommendationCandidates(offeredCards, themeCards)
  } catch (error) {
    if (error instanceof ScryfallRateLimitError) throw error
    snapshots.theme = { error: String(error) }
  }
  try {
    const mechanic = await mechanicRecommendations(deps, identityColours, commanders, offeredCards)
    snapshots.mechanic = { cards: mechanic.map((card) => records.get(card)!) }
    offeredCards = mergeRecommendationCandidates(offeredCards, mechanic)
  } catch (error) {
    if (error instanceof ScryfallRateLimitError) throw error
    snapshots.mechanic = { error: String(error) }
  }
  try {
    const gaps = uncoveredRoleGaps(
      deps.deck ?? [],
      deps.deckTargets ?? defaultDeckTargets,
      offeredCards,
    )
    const roleGap = await roleGapRecommendations(deps, identityColours, gaps, offeredCards)
    snapshots.roleGap = { cards: roleGap.map((card) => records.get(card)!) }
  } catch (error) {
    if (error instanceof ScryfallRateLimitError) throw error
    snapshots.roleGap = { error: String(error) }
  }
  const prepared = prepareCandidates(snapshots, {
    ...deps,
    identity: identityColours,
    collectionMode: 'none',
    collectionSets: [],
    seed: recommendationPoolKey(deps),
    today: deps.today,
  })
  return prepared.pool
}

/**
 * Owned only: every owned card the local card index knows in the commander's colours joins the
 * pool, so the queue is not limited to owned cards other sources happened to find.
 */
export async function ownedRecommendations(
  deps: AppActionContext,
  identityColours: string[],
): Promise<Card[]> {
  if (activeOwnershipMode(deps.ownershipMode, deps.ownedCards) !== 'only' || !deps.fetchLocalCards)
    return []
  try {
    const cards: ScryfallCard[] = await deps.fetchLocalCards({
      colours: identityColours,
      names: Object.keys(deps.ownedCards),
    })
    return prepareCandidates(
      {
        theme: {
          cards: cards.map((card) => ({ card, reason: ownedCardReason, localIndexSnapshot: true })),
        },
      },
      {
        ...deps,
        identity: identityColours,
        collectionMode: 'none',
        collectionSets: [],
        seed: recommendationPoolKey(deps),
        today: deps.today,
      },
    ).pool
  } catch {
    return []
  }
}

async function addCollectionRecommendations(
  deps: AppActionContext,
  offeredCards: Card[],
  identityColours: string[],
  activeCollectionSets: string[],
  activeCollectionMode: CollectionMode,
) {
  if (activeCollectionMode === 'only' && !activeCollectionSets.length) return []
  if (activeCollectionMode === 'none' || !activeCollectionSets.length) return offeredCards
  try {
    const collectionCards = await collectionRecommendations(
      deps,
      identityColours,
      activeCollectionSets,
    )
    return mergeCollectionCandidates(offeredCards, collectionCards, activeCollectionMode)
  } catch (error) {
    if (error instanceof ScryfallRateLimitError || activeCollectionMode === 'only') throw error
    return offeredCards
  }
}

export async function fetchDeckDoctorCandidates(deps: AppActionContext) {
  builderAction(deps, { type: 'discoverDoctor' })
  const { commander, commanderDetails, collectionSets, collectionMode, fetchCard } = deps
  if (!commanderDetails) return []
  const commanders = await Promise.all(
    commanderNames(commander).map((name) => fetchCard(name) as Promise<CommanderCard>),
  )
  const identityColours = commanderDetails.colours
  const offered =
    collectionMode === 'only'
      ? []
      : await coreRecommendations(deps, commanders, identityColours, true)
  const candidates: Card[] = mergeRecommendationCandidates(
    await addCollectionRecommendations(
      deps,
      offered,
      identityColours,
      collectionSets,
      collectionMode,
    ),
    await ownedRecommendations(deps, identityColours),
  )
  const existingNames = new Set([
    ...[...deps.deck, ...deps.sideboard, ...commanders].map(({ name }: { name: string }) => name),
    ...(deps.ignoredCards ?? []),
  ])
  return candidates
    .filter((card) => !existingNames.has(card.name))
    .filter((card) => !cardConstructionError(card, deps.deck, identityColours, deps.deckFormat))
}

export async function fetchDeckDoctorCommanders(deps: AppActionContext): Promise<Card[]> {
  const currentNames = commanderNames(deps.commander)
  if (currentNames.length !== 1) return []
  const themes = [...new Set([deps.theme, ...deps.activeSubThemes].filter(Boolean))]
  const terms = [...new Set(themes.map(themeSearchTerm).filter(Boolean))]
  if (!terms.length) return []

  const requiredColours = new Set(
    [...deps.deck.slice(currentNames.length), ...deps.sideboard].flatMap(
      (card: any) => card.colorIdentity ?? [],
    ),
  )
  const exclusions = [
    deps.excludeGameChangers && '-is:gamechanger',
    deps.excludeUnreleased && releasedBy(deps.today),
  ]
    .filter(Boolean)
    .join(' ')
  const results = await deps.searchCards(
    `${commanderScope(deps.deckFormat)} (${terms.join(' or ')}) ${exclusions}`,
    undefined,
    'edhrec',
  )
  const seen = new Set(currentNames)
  return orderByOwnership<ScryfallCard>(results, deps.ownedCards, deps.ownershipMode)
    .filter((card: ScryfallCard) => {
      if (
        seen.has(card.name) ||
        (deps.deckFormat === 'brawl' &&
          commanderConstructionError([toDeckCard(card)], deps.deckFormat)) ||
        excludedByOptions(card, {
          deckFormat: deps.deckFormat,
          excludeGameChangers: deps.excludeGameChangers,
          excludeTutors: deps.excludeTutors,
          excludeExtraTurns: deps.excludeExtraTurns,
          excludeUnreleased: deps.excludeUnreleased,
          powerTarget: deps.powerTarget,
          today: deps.today,
        }) ||
        ![...requiredColours].every((colour) => card.color_identity.includes(colour))
      )
        return false
      seen.add(card.name)
      return true
    })
    .slice(0, 3)
    .map((card: ScryfallCard) => toCard(card, 'Theme-compatible commander'))
}

async function collectOfferedCards(
  deps: AppActionContext,
  loaded: any,
  preserveDeck: boolean,
  activeCollectionSets: string[],
  activeCollectionMode: CollectionMode,
) {
  const { commanders, identityColours } = loaded
  const { setRecommendationLoadingStep, setLimitedRecommendations } = deps
  setRecommendationLoadingStep('recommendations')
  if (activeCollectionMode === 'only' && !activeCollectionSets.length)
    throw new Error('Select at least one collection for Only collection mode.')
  if (activeCollectionMode === 'only') setLimitedRecommendations(true)
  const offeredCards =
    activeCollectionMode === 'only'
      ? []
      : await coreRecommendations(deps, commanders, identityColours, preserveDeck)
  return mergeRecommendationCandidates(
    await addCollectionRecommendations(
      deps,
      offeredCards,
      identityColours,
      activeCollectionSets,
      activeCollectionMode,
    ),
    await ownedRecommendations(deps, identityColours),
  )
}

// The first batch waits this long for combo data; later rankings pick it up once it loads.
const comboIndexWait = 2_000

/** Known combos among the deck and the new pool, when combo data arrives in time (#502). */
async function initialComboLinks(
  pending: Promise<ComboIndex | null> | undefined,
  deck: DeckCard[],
  commanderCount: number,
  pool: Card[],
): Promise<ComboLink[]> {
  if (!pending) return []
  let timer: ReturnType<typeof setTimeout> | undefined
  const index = await Promise.race([
    pending,
    new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), comboIndexWait)
    }),
  ])
  clearTimeout(timer)
  return index
    ? reachableComboLinks(index, {
        commanders: deck.slice(0, commanderCount),
        cards: [...deck.slice(commanderCount), ...pool],
      })
    : []
}

export function rankInitialRecommendations(
  deps: AppActionContext,
  offeredCards: Card[],
  chosen: string,
  preserveDeck: boolean,
  activeCollectionSets: string[],
  activeCollectionMode: CollectionMode,
  progress?: RecommendationProgress,
  comboLinks: ComboLink[] = [],
) {
  const { setRecommendationState, loadPrintings, preferredPrintSet } = deps
  const result = recommend(
    {
      commander: chosen,
      deckFormat: deps.deckFormat,
      theme: deps.theme,
      recommendationStyle: deps.recommendationStyle,
      powerTarget: deps.powerTarget,
      prioritizeDeckHealth: deps.prioritizeDeckHealth,
      includeCreature: deps.includeCreature,
      maxPrice: deps.maxPrice ?? null,
      deckBudget: deps.deckBudget ?? null,
      ownershipMode: deps.ownershipMode,
      ownedCards: deps.ownedCards,
      deckTargets: deps.deckTargets,
      focusedRole: deps.focusedRole,
      // A setting, like the theme: a fresh pool ranks with it from the first batch (#503).
      opposingStrategies: deps.opposingStrategies,
      opposingAnswerTargets: deps.opposingAnswerTargets,
      identity: deps.commanderDetails?.colours ?? [],
      pool: offeredCards,
      deck: preserveDeck ? deps.deck : [],
      sideboard: preserveDeck ? deps.sideboard : [],
      ignoredCards: preserveDeck ? deps.ignoredCards : [],
      deferredCards: progress?.deferredCards ?? [],
      batchNumber: progress?.batchNumber ?? 1,
      preferenceScores: progress?.preferenceScores ?? (preserveDeck ? deps.preferenceScores : {}),
      activeSubThemes: preserveDeck ? deps.activeSubThemes : [],
      collectionSets: activeCollectionSets,
      collectionMode: activeCollectionMode,
      comboLinks,
    },
    deps.rankRecommendationCards,
  )
  if (result.error) throw new Error(result.error)
  builderAction(deps, { type: 'data', changes: { comboLinks } })
  builderAction(deps, {
    type: 'poolLoaded',
    queue: result.queue,
    deferredCards: result.deferredCards,
    priceCappedFavourites: result.priceCappedFavourites,
    poolKey: recommendationPoolKey({
      ...deps,
      commander: chosen,
      deckFormat: deps.deckFormat,
      activeSubThemes: preserveDeck ? deps.activeSubThemes : [],
      collectionSets: activeCollectionSets,
      collectionMode: activeCollectionMode,
    }),
  })
  if (progress)
    deps.setBatchAnnouncement(`Recommendations updated for batch ${progress.batchNumber}.`)
  setRecommendationState('idle')
  void loadPrintings(
    focusedRecommendations(result.queue, deps.focusedRole, rolesForCard).slice(0, 8),
    activeCollectionSets[0] || (preserveDeck ? preferredPrintSet : ''),
    activeCollectionSets,
    activeCollectionMode,
  )
  return true
}

/** Transport completes in the background; the reducer owns when these candidates become visible. */
export async function bufferLocalCandidates(
  deps: AppActionContext,
  queries: PendingLocalQuery[],
  identity: string[],
  isCurrent: () => boolean,
) {
  if (!queries.length || !deps.fetchLocalCards) return
  const epoch = deps.getBuilderState().fetchEpoch
  const cards = (
    await Promise.all(
      queries.map(async ({ query, roleGap }) => {
        try {
          const cards: ScryfallCard[] = await deps.fetchLocalCards(query)
          if (!roleGap) return cards
          const taken = Object.fromEntries((query.roles ?? []).map((role) => [role, 0]))
          return cards.filter((raw) => {
            const role = rolesForCard(toCard(raw, '')).find(
              (key) => (taken[key] ?? roleGapLimit) < roleGapLimit,
            )
            if (!role) return false
            taken[role] += 1
            return true
          })
        } catch {
          return []
        }
      }),
    )
  ).flat()
  if (!isCurrent() || deps.getBuilderState().fetchEpoch !== epoch) return
  const prepared = prepareCandidates(
    {
      theme: {
        cards: cards.map((card) => ({
          card,
          reason: 'Local card match',
          localIndexSnapshot: true,
        })),
      },
    },
    {
      ...deps,
      identity,
      collectionMode: 'none',
      collectionSets: [],
      seed: recommendationPoolKey(deps),
      today: deps.today,
    },
  )
  builderAction(deps, { type: 'data', changes: { localCandidateBuffer: prepared.pool } })
}

export async function start(
  deps: AppActionContext,
  name: string,
  preserveDeck = false,
  progress?: RecommendationProgress,
) {
  const request = deps.recommendationRequest
  const token = request ? ++request.current : undefined
  const job = deckJob(deps, () => !request || request.current === token)
  deps = job.deps
  const chosen = name.trim()
  if (!chosen) return false
  if (preserveDeck)
    progress ??= {
      deferredCards: deps.deferredCards ?? [],
      batchNumber: deps.batchNumber ?? 1,
      preferenceScores: deps.preferenceScores ?? {},
    }
  const pendingLocal: PendingLocalQuery[] = []
  deps = { ...deps, pendingLocal }
  // Use the same bounded wait for pair exclusions and combo ranking.
  const comboIndex = deps.prepareFirstBatch ? undefined : deps.loadComboIndex?.().catch(() => null)
  const reset = resetRecommendationState(deps, preserveDeck, progress, chosen)
  try {
    const loaded = await loadCommanderCards(deps, chosen)
    if (!job.isCurrent()) return false
    addCommanderCards(deps, loaded, preserveDeck)
    if (deps.prepareFirstBatch) {
      deps.setRecommendationState('idle')
      builderAction(deps, { type: 'data', changes: { recommendationOptionsChanged: false } })
      return true
    }
    const offeredCards = await collectOfferedCards(
      deps,
      loaded,
      preserveDeck,
      reset.activeCollectionSets,
      reset.activeCollectionMode,
    )
    if (!job.isCurrent()) return false
    const comboLinks = await initialComboLinks(
      comboIndex,
      deps.getBuilderState().deck,
      loaded.commanders.length,
      offeredCards,
    )
    if (!job.isCurrent()) return false
    rankInitialRecommendations(
      {
        ...deps,
        commanderDetails: {
          images: loaded.images,
          art: loaded.art,
          printings: loaded.printings,
          selections: loaded.commanders.map(() => 0),
          colours: loaded.identityColours,
        },
      },
      offeredCards,
      chosen,
      preserveDeck,
      reset.activeCollectionSets,
      reset.activeCollectionMode,
      progress,
      comboLinks,
    )
    deps.setFirstBatchPending?.(false)
    void bufferLocalCandidates(deps, pendingLocal, loaded.identityColours, job.isCurrent)
    return true
  } catch (error) {
    if (!job.isCurrent()) return false
    deps.setCollectionError(error instanceof Error ? error.message : 'Suggestions unavailable')
    deps.setRecommendationState('error')
    return false
  }
}
