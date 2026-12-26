import { type DeckFormat } from './deck-format.ts'
import type { DeckCard } from './card-model.ts'
import { partnerPairError } from './commander-pairing.ts'
import { isCommanderCandidate } from './commander-promotion.ts'

const basicLandColours: Record<string, string> = {
  Plains: 'W',
  Island: 'U',
  Swamp: 'B',
  Mountain: 'R',
  Forest: 'G',
}
const copyNumbers: Record<string, number> = {
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
}

export function cardCopyLimit(card: DeckCard) {
  // Rule: CR 903.5b and Oracle copy exceptions (113.6n).
  if (/\bBasic\b/.test(card.faces[0]?.typeLine ?? card.typeLine)) return Infinity
  if (/A deck can have any number of cards named /i.test(card.detail)) return Infinity
  const limit = card.detail.match(/A deck can have up to (\w+) cards named /i)?.[1]
  return limit ? (copyNumbers[limit.toLowerCase()] ?? Number(limit)) : 1
}

// CR 903.12e permits one basic land type alongside Wastes in colourless Brawl.
export function brawlBasicType(card: DeckCard) {
  const line = card.faces[0]?.typeLine ?? card.typeLine
  return /\bBasic\b.*\bLand\b/.test(line)
    ? line.split(/\s+/).find((word) => Object.hasOwn(basicLandColours, word))
    : undefined
}

function formatError(card: DeckCard, format?: DeckFormat) {
  if (format === 'brawl') {
    if (card.brawlLegality === 'banned') return 'Card is banned in Arena Brawl.'
    if (card.brawlLegality !== 'legal') return 'Card is not verified legal in Arena Brawl.'
  } else if (card.commanderLegality !== 'legal') return 'Card is not verified legal in Commander.'
  return ''
}
export function cardConstructionError(
  card: DeckCard,
  deck: DeckCard[],
  colours: string[],
  format?: DeckFormat,
) {
  if (card.dataStatus === 'pending') return 'Current card data is being checked.'
  if (card.dataStatus === 'unavailable') return 'Current card data is unavailable.'
  const legality = formatError(card, format)
  if (legality) return legality
  if (!card.colorIdentity) return 'Card colour identity is unknown. Refresh its card data.'
  if (card.manaValueKnown === false || !Number.isFinite(card.manaValue))
    return 'Card mana value is unknown. Refresh its card data.'
  const basic = format === 'brawl' && !colours.length ? brawlBasicType(card) : undefined
  if (basic) {
    const chosen = deck.map(brawlBasicType).find(Boolean)
    return chosen && chosen !== basic
      ? 'A colourless Arena Brawl deck can use only one basic land type.'
      : ''
  }
  if (card.colorIdentity.some((colour) => !colours.includes(colour)))
    return 'Card is outside your commander’s colour identity.'
  const typeLine = card.faces[0]?.typeLine ?? card.typeLine
  const subtypes = typeLine.split('—')[1]?.split(/\s+/) ?? []
  if (subtypes.some((type) => basicLandColours[type] && !colours.includes(basicLandColours[type])))
    return 'Card is outside your commander’s colour identity.'
  const copies = deck.filter((other) =>
    card.oracleId && other.oracleId ? card.oracleId === other.oracleId : card.name === other.name,
  ).length
  if (copies >= cardCopyLimit(card)) return 'Card is already in your deck at its copy limit.'
  return ''
}

export function commanderConstructionError(commanders: DeckCard[], format?: DeckFormat) {
  if (format === 'brawl' && commanders.length !== 1) return 'Choose one Arena Brawl commander.'
  if (!commanders.length || commanders.length > 2) return 'Choose one commander or a partner pair.'
  for (const card of commanders) {
    const error = cardConstructionError(card, [], card.colorIdentity ?? [], format)
    if (error) return `${card.name}: ${error}`
    if (['The Prismatic Piper', 'Faceless One'].includes(card.name))
      return `${card.name}: chosen-colour commanders are not supported yet.`
  }
  if (commanders.length === 1)
    return isCommanderCandidate(commanders[0], format) ? '' : 'This card cannot be your commander.'
  return partnerPairError(commanders[0], commanders[1])
}
