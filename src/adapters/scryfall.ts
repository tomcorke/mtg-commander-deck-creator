import { commanderScope, type DeckFormat } from '../domain/deck-format.ts'
import { z } from 'zod'
import {
  cardNameKey,
  isScryfallCard,
  parseScryfallCard,
  type ScryfallCard,
  type ScryfallSet,
} from '../domain/card-model.ts'
import type { ScryfallManaSymbol } from '../domain/mana-symbols.ts'
import { releasedBy } from '../domain/recommendation-sources.ts'
import { defaultFinish, finishPrice } from '../domain/printing.ts'
import {
  ProviderRequestError,
  retryTime,
  scheduleRequest,
  setRequestCooldown,
  type RequestPolicy,
} from './request-scheduler.ts'

export type ScryfallIdentifier = {
  name?: string
  oracle_id?: string
  set?: string
  collector_number?: string
}
export type ScryfallFetcher = typeof fetch
export type CollectionFilters = {
  deckFormat?: DeckFormat
  excludeGameChangers: boolean
  excludeTutors: boolean
  excludeExtraTurns: boolean
  excludeUnreleased: boolean
  today?: string
}

export type CardCollectionResponse = {
  data: ScryfallCard[]
  not_found?: ScryfallIdentifier[]
}

export type CardListResponse = {
  data: ScryfallCard[]
  has_more?: boolean
  next_page?: string
  total_cards?: number
  warnings?: string[]
}

const cardListSchema = z.object({
  data: z.array(z.unknown()),
  has_more: z.boolean().optional(),
  next_page: z.string().optional(),
  total_cards: z.number().optional(),
  warnings: z.array(z.string()).optional(),
})

function parseCardList(value: unknown, { omitInvalidCards = false } = {}): CardListResponse {
  const parsed = cardListSchema.safeParse(value)
  if (!parsed.success) throw new Error('Invalid Scryfall card list')
  const result = parsed.data
  const cards = result.data.map(parseScryfallCard)
  if (!omitInvalidCards && cards.some((card) => card === undefined))
    throw new Error('Invalid Scryfall card list')
  return {
    ...result,
    data: cards.filter((card) => card !== undefined),
  }
}

export class ScryfallRateLimitError extends ProviderRequestError {
  readonly retryAt: number
  readonly estimated: boolean

  constructor(retryAt: number, estimated: boolean) {
    const seconds = Math.max(0, Math.ceil((retryAt - Date.now()) / 1000))
    const unit = seconds >= 60 ? 'minute' : 'second'
    const count = Math.ceil(seconds / (unit === 'minute' ? 60 : 1))
    const at = new Date(retryAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    super(
      `Scryfall rate limit reached. ${
        seconds
          ? `Try again in ${estimated ? 'about ' : ''}${count} ${unit}${count === 1 ? '' : 's'} (at ${at}).`
          : 'Try again now.'
      }`,
      429,
      retryAt,
    )
    this.name = 'ScryfallRateLimitError'
    this.retryAt = retryAt
    this.estimated = estimated
  }
}

function rateLimitError(response: Response) {
  const { retryAt, estimated } = retryTime(response)
  return new ScryfallRateLimitError(retryAt, estimated)
}

// ponytail: cooldown is per client/tab; use BroadcastChannel if multi-tab coordination becomes necessary.
const rateLimits = new WeakMap<ScryfallFetcher, ProviderRequestError>()
function checkCooldown(fetcher: ScryfallFetcher) {
  const cooldown = rateLimits.get(fetcher)
  if (cooldown && (cooldown.retryAt ?? 0) > Date.now())
    throw cooldown instanceof ScryfallRateLimitError
      ? new ScryfallRateLimitError(cooldown.retryAt, cooldown.estimated)
      : cooldown
}

async function requestScryfall(
  input: string,
  fetcher: ScryfallFetcher,
  init?: RequestInit,
  policy: RequestPolicy = {},
) {
  init?.signal?.throwIfAborted()
  checkCooldown(fetcher)
  return scheduleRequest(
    fetcher,
    500,
    async () => {
      checkCooldown(fetcher)
      policy.onDispatch?.()
      let response: Response
      try {
        response = await fetcher(input, {
          ...init,
          headers: { Accept: 'application/json', ...init?.headers },
        })
      } catch (error) {
        if (init?.signal?.aborted) throw error
        throw new ProviderRequestError('Scryfall network unavailable')
      }
      if (
        response.status === 429 ||
        (response.status >= 500 && response.headers.has('Retry-After'))
      ) {
        const error =
          response.status === 429
            ? rateLimitError(response)
            : new ProviderRequestError(
                'Scryfall unavailable',
                response.status,
                retryTime(response).retryAt,
              )
        const previous = rateLimits.get(fetcher)
        const limit =
          !previous || (error.retryAt ?? 0) >= (previous.retryAt ?? 0) ? error : previous
        rateLimits.set(fetcher, limit)
        setRequestCooldown(fetcher, 500, limit.retryAt ?? 0)
        await response.body?.cancel()
        throw limit
      }
      // Keep the slot until the body finishes, not just until headers arrive.
      const body = response.body
        ? await response.arrayBuffer().catch((error) => {
            if (init?.signal?.aborted) throw error
            throw new ProviderRequestError('Scryfall network unavailable')
          })
        : null
      return new Response(body, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      })
    },
    init?.signal ?? undefined,
    policy,
  )
}

/** A card, a card list, or one search page with Scryfall's match count. */
type CacheValue = ScryfallCard | ScryfallCard[] | CardListResponse
type RequestJob = {
  controller: AbortController
  users: number
  settled: boolean
  policy?: RequestPolicy
}
type PendingValue = { job: RequestJob; promise: Promise<CacheValue | undefined> }
type SessionCache = {
  values: Map<string, { value: CacheValue; expiresAt: number }>
  pending: Map<string, PendingValue>
}

export const scryfallCacheLifetime = 15 * 60_000
const sessions = new WeakMap<ScryfallFetcher, SessionCache>()
const symbologyRequests = new WeakMap<
  ScryfallFetcher,
  Promise<ReadonlyMap<string, ScryfallManaSymbol>>
>()

// Clearing data does not clear the provider cooldown or interrupt existing consumers.
export function clearScryfallCache(fetcher: ScryfallFetcher = fetch) {
  sessions.delete(fetcher)
  symbologyRequests.delete(fetcher)
}

function sessionCache(fetcher: ScryfallFetcher) {
  let cache = sessions.get(fetcher)
  if (!cache) {
    cache = { values: new Map(), pending: new Map() }
    sessions.set(fetcher, cache)
  }
  return cache
}

const identifierKey = ({ name, oracle_id, set, collector_number }: ScryfallIdentifier) =>
  oracle_id
    ? `oracle:${oracle_id}`
    : set && collector_number
      ? `printing:${set.toLowerCase()}:${collector_number}`
      : `name:${cardNameKey(name ?? '')}`

function cachedValue(cache: SessionCache, key: string) {
  const entry = cache.values.get(key)
  if (entry && entry.expiresAt > Date.now()) return entry.value
  cache.values.delete(key)
}

function rememberValue(cache: SessionCache, key: string, value: CacheValue) {
  cache.values.delete(key)
  cache.values.set(key, {
    value: structuredClone(value),
    expiresAt: Date.now() + scryfallCacheLifetime,
  })
  // ponytail: cap at 2,000 session entries; use a byte budget if printing lists grow too large.
  if (cache.values.size > 2_000) cache.values.delete(cache.values.keys().next().value!)
}

function rememberPrintings(cache: SessionCache, cards: ScryfallCard[]) {
  for (const card of cards)
    if (isScryfallCard(card))
      rememberValue(
        cache,
        identifierKey({ set: card.set, collector_number: card.collector_number }),
        card,
      )
}

function rememberResult(cache: SessionCache, key: string, value: CacheValue) {
  const cards = Array.isArray(value) ? value : 'data' in value ? value.data : [value]
  if (!cards.every(isScryfallCard)) return
  rememberValue(cache, key, value)
  rememberPrintings(cache, cards)
  if (key.startsWith('name:') && !Array.isArray(value) && !('data' in value))
    rememberValue(cache, identifierKey({ name: value.name }), value)
}

function registerPending(
  cache: SessionCache,
  key: string,
  job: RequestJob,
  result: Promise<CacheValue | undefined>,
) {
  const pending: PendingValue = {
    job,
    promise: result.then(
      (value) => {
        job.settled = true
        if (cache.pending.get(key) !== pending) return value
        cache.pending.delete(key)
        if (value !== undefined && !job.controller.signal.aborted) rememberResult(cache, key, value)
        return value
      },
      (error) => {
        job.settled = true
        if (cache.pending.get(key) === pending) cache.pending.delete(key)
        throw error
      },
    ),
  }
  cache.pending.set(key, pending)
  return pending
}

function waitForValue(
  cache: SessionCache,
  pending: PendingValue,
  signal?: AbortSignal,
  background = false,
) {
  const { job } = pending
  if (!background && job.policy) job.policy.background = false
  job.users++
  return new Promise<CacheValue | undefined>((resolve, reject) => {
    let released = false
    const release = () => {
      if (released) return
      released = true
      signal?.removeEventListener('abort', abort)
      if (--job.users === 0 && !job.settled) {
        job.controller.abort()
        for (const [key, value] of cache.pending) if (value.job === job) cache.pending.delete(key)
      }
    }
    const abort = () => {
      release()
      reject(signal?.reason)
    }
    signal?.addEventListener('abort', abort, { once: true })
    pending.promise.then(
      (value) => {
        release()
        resolve(structuredClone(value))
      },
      (error) => {
        release()
        reject(error)
      },
    )
    if (signal?.aborted) abort()
  })
}

function cachedRequest(
  cache: SessionCache,
  key: string,
  load: (signal: AbortSignal) => Promise<CacheValue | undefined>,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted()
  const value = cachedValue(cache, key)
  if (value !== undefined) return Promise.resolve(structuredClone(value))
  let pending = cache.pending.get(key)
  if (!pending) {
    const job = { controller: new AbortController(), users: 0, settled: false }
    pending = registerPending(cache, key, job, load(job.controller.signal))
  }
  return waitForValue(cache, pending, signal)
}

const collectionResponse = (response: Response) => response.ok || response.status < 500

const defaultBasicNames = new Set(['plains', 'island', 'swamp', 'mountain', 'forest', 'wastes'])

async function defaultBasicPrinting(
  card: ScryfallCard,
  fetcher: ScryfallFetcher,
  signal?: AbortSignal,
) {
  if (!defaultBasicNames.has(cardNameKey(card.name))) return card
  const today = new Date().toISOString().slice(0, 10)
  const releasedPaper = (printing: ScryfallCard) =>
    !!printing.released_at &&
    printing.released_at <= today &&
    printing.games?.includes('paper') === true &&
    !printing.digital
  const priced = (printing: ScryfallCard) =>
    finishPrice(printing, defaultFinish(printing.finishes)) !== undefined
  if (releasedPaper(card) && priced(card)) return card
  const url = new URL(card.prints_search_uri || 'https://api.scryfall.com/cards/search')
  url.searchParams.set('q', `!"${card.name}" game:paper date<=${today}`)
  url.searchParams.set('unique', 'prints')
  url.searchParams.set('order', 'released')
  url.searchParams.set('dir', 'desc')
  let fallback = releasedPaper(card) ? card : undefined
  let page = url.toString()
  while (page) {
    const response = await requestScryfall(page, fetcher, { signal })
    if (!response.ok) break
    const result = parseCardList(await response.json())
    const printings = result.data.filter(releasedPaper)
    const selected = printings.find(priced)
    if (selected) return selected
    fallback ??= printings[0]
    page = result.has_more && result.next_page ? result.next_page : ''
  }
  if (!fallback) throw new Error('Released basic land printing unavailable')
  return fallback
}

export async function fetchScryfallCollection(
  identifiers: ScryfallIdentifier[],
  fetcher: ScryfallFetcher = fetch,
  pause = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  signal?: AbortSignal,
  policy: RequestPolicy = {},
) {
  const attempts = policy.background ? 1 : 3
  let lastStatus = 500
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const response = await requestScryfall(
        'https://api.scryfall.com/cards/collection',
        fetcher,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identifiers }),
          signal,
        },
        policy,
      )
      if (collectionResponse(response) || policy.background) return response
      lastStatus = response.status
    } catch (error) {
      if (
        signal?.aborted ||
        (error instanceof ProviderRequestError && error.retryAt !== undefined) ||
        attempt === attempts - 1
      )
        throw error
    }
    if (attempt < attempts - 1) await pause(500 * 2 ** attempt)
  }
  throw new ProviderRequestError('Scryfall unavailable', lastStatus)
}

export async function fetchScryfallCard<T extends ScryfallCard = ScryfallCard>(
  name: string,
  fetcher: ScryfallFetcher = fetch,
  signal?: AbortSignal,
) {
  const card = await cachedRequest(
    sessionCache(fetcher),
    identifierKey({ name }),
    async (sharedSignal) => {
      const response = await requestScryfall(
        `https://api.scryfall.com/cards/named?exact=${encodeURIComponent(name)}`,
        fetcher,
        { signal: sharedSignal },
      )
      if (response.status === 404) return undefined
      if (!response.ok) throw new Error('Scryfall card unavailable')
      const card = parseScryfallCard(await response.json())
      if (!card) throw new Error('Scryfall card data is incomplete')
      return defaultBasicPrinting(card, fetcher, sharedSignal)
    },
    signal,
  )
  signal?.throwIfAborted()
  if (!card) throw new Error('Scryfall card unavailable')
  return card as T
}

/** Random draws bypass the query cache so each re-roll makes a fresh choice. */
export async function fetchRandomScryfallCommander(
  previousOracleId?: string,
  signal?: AbortSignal,
  fetcher: ScryfallFetcher = fetch,
  deckFormat?: DeckFormat,
) {
  const query = `${commanderScope(deckFormat)} date<=today${previousOracleId ? ` -oracleid:${previousOracleId}` : ''}`
  const response = await requestScryfall(
    `https://api.scryfall.com/cards/random?q=${encodeURIComponent(query)}`,
    fetcher,
    { signal },
  )
  if (!response.ok) throw new Error('Random commander unavailable. Please try again.')
  const card = parseScryfallCard(await response.json())
  signal?.throwIfAborted()
  if (!card) throw new Error('Random commander data is incomplete. Please try again.')
  return card
}

function isScryfallManaSymbol(value: unknown): value is ScryfallManaSymbol {
  if (typeof value !== 'object' || value === null) return false
  const symbol = value as Record<string, unknown>
  return (
    typeof symbol.symbol === 'string' &&
    typeof symbol.english === 'string' &&
    typeof symbol.svg_uri === 'string'
  )
}

export function fetchScryfallSymbology(fetcher: ScryfallFetcher = fetch) {
  let pending = symbologyRequests.get(fetcher)
  if (!pending) {
    pending = requestScryfall('https://api.scryfall.com/symbology', fetcher).then(
      async (response) => {
        if (!response.ok) throw new Error('Scryfall symbology unavailable')
        const result = (await response.json()) as { data?: unknown[] }
        if (!Array.isArray(result.data) || !result.data.every(isScryfallManaSymbol))
          throw new Error('Invalid Scryfall symbology response')
        return new Map(result.data.map((symbol) => [symbol.symbol, symbol]))
      },
    )
    symbologyRequests.set(fetcher, pending)
    void pending.catch(() => {
      if (symbologyRequests.get(fetcher) === pending) symbologyRequests.delete(fetcher)
    })
  }
  return pending
}

function matchingCard(identifier: ScryfallIdentifier, cards: ScryfallCard[]) {
  const key = identifierKey(identifier)
  return cards.find((card) =>
    identifier.oracle_id
      ? card.oracle_id === identifier.oracle_id
      : identifier.set && identifier.collector_number
        ? identifierKey({ set: card.set, collector_number: card.collector_number }) === key
        : identifierKey({ name: card.name }) === key,
  )
}

export async function resolveScryfallIdentifiers(
  identifiers: ScryfallIdentifier[],
  fetcher: ScryfallFetcher = fetch,
  signal?: AbortSignal,
  policy: RequestPolicy = {},
): Promise<CardCollectionResponse> {
  signal?.throwIfAborted()
  const cache = sessionCache(fetcher)
  const unique = new Map(identifiers.map((identifier) => [identifierKey(identifier), identifier]))
  const cached = new Map([...unique.keys()].map((key) => [key, cachedValue(cache, key)]))
  const missing = [...unique].filter(
    ([key]) => cached.get(key) === undefined && !cache.pending.has(key),
  )
  let previous: Promise<unknown> = Promise.resolve()
  for (let index = 0; index < missing.length; index += 75) {
    const batch = missing.slice(index, index + 75)
    const job = { controller: new AbortController(), users: 0, settled: false, policy }
    const result = previous.then(async () => {
      const response = await fetchScryfallCollection(
        batch.map(([, identifier]) => identifier),
        fetcher,
        undefined,
        job.controller.signal,
        policy,
      )
      if (!response.ok) throw new ProviderRequestError('Scryfall unavailable', response.status)
      return parseCardList(await response.json(), { omitInvalidCards: true }).data
    })
    previous = result
    for (const [key, identifier] of batch)
      registerPending(
        cache,
        key,
        job,
        result.then(async (cards) => {
          const card = matchingCard(identifier, cards)
          return card && identifier.name && !identifier.set && !identifier.oracle_id
            ? defaultBasicPrinting(card, fetcher, job.controller.signal)
            : card
        }),
      )
  }
  const cards = await Promise.all(
    [...unique].map(([key]) => {
      const value = cached.get(key)
      return value !== undefined
        ? Promise.resolve(structuredClone(value) as ScryfallCard)
        : (waitForValue(cache, cache.pending.get(key)!, signal, policy.background) as Promise<
            ScryfallCard | undefined
          >)
    }),
  )
  signal?.throwIfAborted()
  return {
    data: cards.filter((card): card is ScryfallCard => card !== undefined),
    not_found: [...unique.values()].filter((_, index) => !cards[index]),
  }
}

export async function fetchScryfallCardsByIdentifiers(
  identifiers: ScryfallIdentifier[],
  fetcher: ScryfallFetcher = fetch,
  signal?: AbortSignal,
  policy: RequestPolicy = {},
) {
  return (await resolveScryfallIdentifiers(identifiers, fetcher, signal, policy)).data
}

export async function fetchScryfallPrintings(
  uri: string,
  fetcher: ScryfallFetcher = fetch,
  signal?: AbortSignal,
  onPage?: (loaded: ScryfallCard[], total: number) => void,
) {
  const cards = await cachedRequest(
    sessionCache(fetcher),
    `printings:${uri}`,
    async (sharedSignal) => {
      const printings: ScryfallCard[] = []
      let url = uri
      while (url) {
        const response = await requestScryfall(url, fetcher, { signal: sharedSignal })
        if (!response.ok) return undefined
        const result = parseCardList(await response.json())
        printings.push(...result.data)
        onPage?.([...printings], result.total_cards ?? printings.length)
        url = result.has_more && result.next_page ? result.next_page : ''
      }
      return printings
    },
    signal,
  )
  signal?.throwIfAborted()
  return (cards ?? []) as ScryfallCard[]
}

export async function searchScryfall(
  query: string,
  fetcher: ScryfallFetcher = fetch,
  signal?: AbortSignal,
  order?: string,
  maxPages = 1,
) {
  const cards: ScryfallCard[] = []
  for (let page = 1; page <= maxPages; page++) {
    const result = await searchScryfallPage(query, fetcher, signal, order, page)
    cards.push(...result.data)
    if (!result.has_more) break
  }
  return cards
}

/** Discovery searches (one page unless `maxPages` says otherwise) share the card cache, pending jobs, and scheduler. */
export async function searchScryfallCached(
  query: string,
  fetcher: ScryfallFetcher = fetch,
  signal?: AbortSignal,
  order = 'name',
  maxPages = 1,
) {
  const cards = await cachedRequest(
    sessionCache(fetcher),
    `search:${order}:${maxPages}:${query}`,
    async (sharedSignal) => searchScryfall(query, fetcher, sharedSignal, order, maxPages),
    signal,
  )
  signal?.throwIfAborted()
  return (cards ?? []) as ScryfallCard[]
}

/**
 * One search page with Scryfall's match count and whether more pages follow; it shares the card
 * cache, pending jobs, and scheduler with `searchScryfallCached`.
 */
export async function searchScryfallPageCached(
  query: string,
  fetcher: ScryfallFetcher = fetch,
  signal?: AbortSignal,
  order = 'name',
  page = 1,
): Promise<CardListResponse> {
  const result = await cachedRequest(
    sessionCache(fetcher),
    `searchpage:${order}:${page}:${query}`,
    async (sharedSignal) => searchScryfallPage(query, fetcher, sharedSignal, order, page),
    signal,
  )
  signal?.throwIfAborted()
  return (result as CardListResponse | undefined) ?? { data: [], total_cards: 0, has_more: false }
}

export async function searchScryfallPage(
  query: string,
  fetcher: ScryfallFetcher = fetch,
  signal?: AbortSignal,
  order = 'name',
  page = 1,
): Promise<CardListResponse> {
  const cache = sessionCache(fetcher)
  const params = new URLSearchParams({ q: query, unique: 'cards', order, page: String(page) })
  const response = await requestScryfall(
    `https://api.scryfall.com/cards/search?${params}`,
    fetcher,
    { signal },
  )
  if (response.status === 404) return { data: [], total_cards: 0, has_more: false }
  if (!response.ok) throw new Error('Scryfall unavailable. Try again.')
  const result = parseCardList(await response.json())
  signal?.throwIfAborted()
  rememberPrintings(cache, result.data)
  return result
}

export async function fetchScryfallCreatureTypes(
  fetcher: ScryfallFetcher = fetch,
  signal?: AbortSignal,
) {
  const response = await requestScryfall(
    'https://api.scryfall.com/catalog/creature-types',
    fetcher,
    {
      signal,
    },
  )
  if (!response.ok) throw new Error('Scryfall creature-type catalog unavailable')
  const result = (await response.json()) as { data?: unknown; total_values?: unknown }
  if (
    !Array.isArray(result.data) ||
    !result.data.length ||
    result.total_values !== result.data.length ||
    !result.data.every((type) => typeof type === 'string' && type.trim().length > 0) ||
    new Set(result.data).size !== result.data.length
  )
    throw new Error('Invalid Scryfall creature-type catalog')
  return result.data as string[]
}

export async function fetchScryfallSets(fetcher: ScryfallFetcher = fetch, signal?: AbortSignal) {
  const response = await requestScryfall('https://api.scryfall.com/sets', fetcher, { signal })
  if (!response.ok) throw new Error('Scryfall sets unavailable')
  const result = (await response.json()) as { data: ScryfallSet[] }
  return result.data
    .filter((set) => set.set_type !== 'token' && set.set_type !== 'memorabilia')
    .sort((left, right) => (right.released_at ?? '').localeCompare(left.released_at ?? ''))
}

function collectionQuery(
  identityColours: string[],
  selectedSets: string[],
  filters: CollectionFilters,
) {
  const identity = identityColours.join('').toLowerCase() || 'c'
  const bracketFilters = [
    filters.excludeGameChangers && '-is:gamechanger',
    filters.excludeUnreleased && releasedBy(filters.today),
  ]
    .filter(Boolean)
    .join(' ')
  const setQuery = selectedSets.map((code) => `set:${code}`).join(' or ')
  return `id<=${identity} legal:${filters.deckFormat ?? 'commander'} (${setQuery}) ${bracketFilters}`
}

export async function fetchScryfallCollectionCount(
  identityColours: string[],
  selectedSets: string[],
  filters: CollectionFilters,
  fetcher: ScryfallFetcher = fetch,
  signal?: AbortSignal,
) {
  const query = collectionQuery(identityColours, selectedSets, filters)
  const response = await requestScryfall(
    `https://api.scryfall.com/cards/search?q=${encodeURIComponent(query)}&unique=cards`,
    fetcher,
    { signal },
  )
  if (response.status === 404) return 0
  if (!response.ok) throw new Error('Scryfall unavailable')
  return ((await response.json()) as CardListResponse).total_cards ?? 0
}

export async function fetchScryfallCollectionCards(
  identityColours: string[],
  selectedSets: string[],
  filters: CollectionFilters,
  fetcher: ScryfallFetcher = fetch,
) {
  const cache = sessionCache(fetcher)
  const query = collectionQuery(identityColours, selectedSets, filters)
  const cards: ScryfallCard[] = []
  let url = `https://api.scryfall.com/cards/search?q=${encodeURIComponent(query)}&unique=cards&order=set`

  while (url) {
    const response = await requestScryfall(url, fetcher)
    if (!response.ok) {
      if (response.status === 404 && !cards.length) return []
      throw new Error('Scryfall unavailable')
    }
    const result = parseCardList(await response.json())
    cards.push(...result.data)
    url = result.has_more && result.next_page ? result.next_page : ''
  }

  rememberPrintings(cache, cards)
  return cards.filter(
    (card, index, all) => all.findIndex((item) => item.name === card.name) === index,
  )
}
