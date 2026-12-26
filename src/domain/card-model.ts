import { z } from 'zod'
import { hasBackFace } from './card-layout.ts'
import { cardText } from './recommendation-scoring.ts'
import { tagsFor } from './recommendation-themes.ts'
import { toRecommendationCard } from './recommendation-sources.ts'
import { scryfallTypeLine } from './scryfall-type-line.ts'
import type { RecommendationCard, RecommendationSource } from './recommendation-types.ts'

export type CardFinish = 'nonfoil' | 'foil' | 'etched'

export type Printing = {
  image: string
  backImage?: string
  art?: string
  set: string
  setName?: string
  collectorNumber: string
  scryfallUri?: string
  price?: string
  priceUri?: string
  finish?: CardFinish
  foilType?: string
  /** Memorabilia, oversized, digital or non-English: offered to pick, never chosen automatically. */
  nonStandard?: true
}

export type PrintingLike = Pick<Printing, 'image' | 'set' | 'collectorNumber' | 'finish'> &
  Partial<Pick<Printing, 'price' | 'nonStandard'>>

export type ScryfallCardFace = {
  oracle_id?: string
  cmc?: number
  colors?: string[]
  type_line?: string
  mana_cost?: string
  oracle_text?: string
  power?: string
  toughness?: string
  image_uris?: { normal: string; art_crop?: string }
}

export type ScryfallCard = {
  name: string
  oracle_id?: string
  layout?: string
  type_line: string
  mana_cost?: string
  cmc?: number
  oracle_text?: string
  power?: string
  toughness?: string
  produced_mana?: string[]
  colors?: string[]
  color_identity: string[]
  legalities?: { commander?: string; brawl?: string }
  set: string
  set_name?: string
  set_type?: string
  lang?: string
  digital?: boolean
  games?: string[]
  oversized?: boolean
  collector_number: string
  scryfall_uri?: string
  prints_search_uri: string
  purchase_uris?: { tcgplayer?: string; cardmarket?: string; cardhoarder?: string }
  finishes?: CardFinish[]
  promo_types?: string[]
  released_at?: string
  /** Scryfall's EDHREC popularity rank; lower is more popular. */
  edhrec_rank?: number
  game_changer?: boolean | null
  prices?: { usd?: string | null; usd_foil?: string | null; usd_etched?: string | null }
  image_uris?: { normal: string; art_crop?: string }
  card_faces?: ScryfallCardFace[]
}

const faceSchema = z.object({
  oracle_id: z.string().optional(),
  cmc: z.number().optional(),
  colors: z.array(z.string()).optional(),
  type_line: z.string().optional(),
  mana_cost: z.string().optional(),
  oracle_text: z.string().optional(),
  power: z.string().optional(),
  toughness: z.string().optional(),
  image_uris: z.object({ normal: z.string(), art_crop: z.string().optional() }).optional(),
})
const scryfallCardSchema = z.object({
  name: z.string().trim().min(1),
  oracle_id: z.string().optional(),
  type_line: z.string(),
  colors: z.array(z.string()).optional(),
  color_identity: z.array(z.enum(['W', 'U', 'B', 'R', 'G'])),
  set: z.string(),
  collector_number: z.string(),
  prints_search_uri: z.string(),
  layout: z.string().optional(),
  mana_cost: z.string().optional(),
  cmc: z.number().optional(),
  oracle_text: z.string().optional(),
  power: z.string().optional(),
  toughness: z.string().optional(),
  produced_mana: z.array(z.string()).optional(),
  card_faces: z.array(faceSchema).optional(),
  legalities: z
    .object({ commander: z.string().optional(), brawl: z.string().optional() })
    .optional(),
  game_changer: z.boolean().nullable().optional(),
  released_at: z.iso.date().optional(),
  edhrec_rank: z.number().optional(),
  set_name: z.string().optional(),
  scryfall_uri: z.string().optional(),
  finishes: z.array(z.enum(['nonfoil', 'foil', 'etched'])).optional(),
  promo_types: z.array(z.string()).optional(),
  prices: z
    .object({
      usd: z.string().nullable().optional(),
      usd_foil: z.string().nullable().optional(),
      usd_etched: z.string().nullable().optional(),
    })
    .optional(),
  purchase_uris: z
    .object({
      tcgplayer: z.string().optional(),
      cardmarket: z.string().optional(),
      cardhoarder: z.string().optional(),
    })
    .optional(),
  image_uris: z.object({ normal: z.string(), art_crop: z.string().optional() }).optional(),
})
export const isScryfallCard = (value: unknown): value is ScryfallCard =>
  scryfallCardSchema.safeParse(value).success

/** Validate external data and give face-only layouts the root type expected by app consumers. */
export function parseScryfallCard(value: unknown): ScryfallCard | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const raw = value as Record<string, unknown>
  const faces = z.array(faceSchema).optional().safeParse(raw.card_faces)
  if (!faces.success) return undefined
  const typeLine =
    raw.type_line === undefined ? scryfallTypeLine({ card_faces: faces.data }) : raw.type_line
  const card = { ...raw, type_line: typeLine || raw.type_line }
  return isScryfallCard(card) ? normalizeScryfallGameplay(card) : undefined
}

/** Provider observation (2026-11-15): reversible printings store gameplay fields on faces.
 * Keep the primary face's mana value, including Omen halves; never sum alternate presentations.
 */
export function normalizeScryfallGameplay(card: ScryfallCard): ScryfallCard {
  if (card.layout !== 'reversible_card') return card
  const faces = card.card_faces ?? []
  const front = faces[0]
  const sharedOracleId =
    front?.oracle_id && faces.every((face) => face.oracle_id === front.oracle_id)
      ? front.oracle_id
      : undefined
  return {
    ...card,
    oracle_id: card.oracle_id ?? sharedOracleId,
    cmc: card.cmc ?? front?.cmc,
    colors:
      card.colors ??
      (faces.some((face) => face.colors !== undefined)
        ? [...new Set(faces.flatMap((face) => face.colors ?? []))]
        : undefined),
    mana_cost: card.mana_cost ?? front?.mana_cost,
    oracle_text:
      card.oracle_text ??
      [...new Set(faces.map((face) => face.oracle_text).filter(Boolean))].join('\n'),
    power: card.power ?? front?.power,
    toughness: card.toughness ?? front?.toughness,
  }
}

export type CommanderCard = ScryfallCard & {
  related_uris?: { edhrec?: string }
}

export type ScryfallSet = {
  code: string
  name: string
  set_type?: string
  released_at?: string
  card_count?: number
  digital?: boolean
  parent_set_code?: string
  icon_svg_uri?: string
}

export type Card = RecommendationCard & {
  printings?: Printing[]
  printing?: number
  printingManuallySelected?: boolean
}

export type DeckCard = Omit<RecommendationCard, 'reason' | 'source' | 'printsUri'> & {
  printsUri?: string
  printings?: Printing[]
  printing?: number
  printingManuallySelected?: boolean
  source?: RecommendationSource
}

export type DeckCardLocation = { board: 'deck' | 'sideboard'; index: number }

export type CommanderDetails = {
  images: string[]
  art: string[]
  colours: string[]
  printings: Printing[][]
  selections: number[]
}

export type ExportFormat = 'moxfield' | 'plain' | 'csv'

export const cardNameKey = (name: string) =>
  name
    .trim()
    .toLowerCase()
    .split(/\s+\/\/?\s+/)[0]

export const scryfallImage = (card: ScryfallCard) =>
  card.image_uris?.normal ?? card.card_faces?.[0]?.image_uris?.normal ?? ''

export const scryfallBackImage = (card: ScryfallCard) =>
  hasBackFace(card.layout) ? card.card_faces?.[1]?.image_uris?.normal : undefined

export const cardTags = (card: ScryfallCard) =>
  tagsFor(`${scryfallTypeLine(card)}\n${cardText(card)}`, scryfallTypeLine(card))

export const toCard = (card: ScryfallCard, reason: string): Card => ({
  ...toRecommendationCard(card, reason),
  source: 'scryfall',
})

export const toDeckCardFromRecommendation = (card: Card): DeckCard => ({
  name: card.name,
  layout: card.layout,
  seedEvidence: card.seedEvidence,
  typeLine: card.typeLine,
  colorIdentity: card.colorIdentity,
  oracleId: card.oracleId,
  commanderLegality: card.commanderLegality,
  brawlLegality: card.brawlLegality,
  manaValueKnown: card.manaValueKnown,
  gameChanger: card.gameChanger,
  dataStatus: card.dataStatus,
  dataWarnings: card.dataWarnings,
  manaCost: card.manaCost,
  manaValue: card.manaValue,
  detail: card.detail,
  producedMana: card.producedMana,
  faces: card.faces,
  power: card.power,
  toughness: card.toughness,
  set: card.set,
  setName: card.setName,
  collectorNumber: card.collectorNumber,
  scryfallUri: card.scryfallUri,
  printsUri: card.printsUri,
  image: card.image,
  backImage: card.backImage,
  price: card.price,
  priceUri: card.priceUri,
  tags: card.tags,
  printings: card.printings,
  printing: card.printing ?? 0,
  printingManuallySelected: card.printingManuallySelected,
  finish: card.finish,
  foilType: card.foilType,
})

export const toDeckCard = (card: ScryfallCard): DeckCard => {
  card = normalizeScryfallGameplay(card)
  return {
    name: card.name,
    layout: card.layout ?? 'normal',
    typeLine: scryfallTypeLine(card),
    colorIdentity: card.color_identity,
    oracleId: card.oracle_id,
    commanderLegality: card.legalities?.commander,
    brawlLegality: card.legalities?.brawl,
    manaValueKnown: Number.isFinite(card.cmc),
    gameChanger: card.game_changer ?? undefined,
    manaCost: card.mana_cost ?? card.card_faces?.[0]?.mana_cost ?? '',
    manaValue: card.cmc ?? 0,
    detail: cardText(card),
    producedMana: card.produced_mana ?? [],
    faces:
      card.card_faces?.map((face) => ({
        typeLine: face.type_line ?? '',
        manaCost: face.mana_cost ?? '',
        detail: face.oracle_text,
      })) ?? [],
    power: card.power ?? card.card_faces?.[0]?.power,
    toughness: card.toughness ?? card.card_faces?.[0]?.toughness,
    set: card.set,
    setName: card.set_name,
    collectorNumber: card.collector_number,
    scryfallUri: card.scryfall_uri,
    printsUri: card.prints_search_uri,
    image: scryfallImage(card),
    backImage: scryfallBackImage(card),
    price: card.prices?.usd ?? undefined,
    priceUri: card.purchase_uris?.tcgplayer,
    tags: cardTags(card),
    printing: 0,
  }
}

/** "2/3" for a creature card, shown after its rules text as printed cards do (#486). */
export const cardPowerToughness = (card: Pick<DeckCard, 'power' | 'toughness'>) =>
  card.power && card.toughness ? `${card.power}/${card.toughness}` : undefined

export const cardScryfallUri = (card: Pick<DeckCard, 'scryfallUri' | 'set' | 'collectorNumber'>) =>
  card.scryfallUri ??
  `https://scryfall.com/card/${card.set}/${encodeURIComponent(card.collectorNumber)}`

export const cardPrintingsUri = (card: Pick<Card, 'name'>) =>
  `https://scryfall.com/search?q=${encodeURIComponent(`!"${card.name}"`)}&unique=prints`

export function edhrecSlug(url: string | undefined, name: string) {
  let source = name.split(' // ', 1)[0]
  if (url) {
    try {
      const parsed = new URL(url)
      source =
        parsed.pathname.match(/\/commanders\/([^/?#]+)/)?.[1] ??
        parsed.searchParams.get('cc') ??
        source
    } catch {}
  }
  return source
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
}

/** Where a card's details credit it: EDHREC-sourced recommendations link there, anything else to Scryfall. */
export const cardSourceLink = (
  card: Pick<DeckCard, 'name' | 'set' | 'collectorNumber' | 'scryfallUri' | 'source'>,
) =>
  card.source === 'edhrec'
    ? { label: 'EDHREC', uri: `https://edhrec.com/cards/${edhrecSlug(undefined, card.name)}` }
    : { label: 'Scryfall', uri: cardScryfallUri(card) }
