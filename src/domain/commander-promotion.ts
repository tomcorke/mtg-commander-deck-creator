import { type DeckFormat } from './deck-format.ts'
import type { DeckCard } from './card-model.ts'

const manaColours = ['W', 'U', 'B', 'R', 'G'] as const
const colourNames: Record<(typeof manaColours)[number], string> = {
  W: 'White',
  U: 'Blue',
  B: 'Black',
  R: 'Red',
  G: 'Green',
}
type CommanderCandidate = Pick<
  DeckCard,
  'name' | 'typeLine' | 'manaCost' | 'detail' | 'faces' | 'power' | 'toughness'
> & { colorIdentity?: string[] }

export type CommanderPromotionInfo<T = Pick<DeckCard, 'name'>> = {
  canPromote: boolean
  missingColours: string[]
  dependentCards: T[]
  error?: string
}

function distinct(values: string[]) {
  return [...new Set(values)]
}

export function cardColourIdentity(card: CommanderCandidate) {
  return distinct(card.colorIdentity ?? [])
}

function typeLines(card: Pick<CommanderCandidate, 'typeLine' | 'faces'>) {
  return [card.faces[0]?.typeLine ?? card.typeLine.split(' // ')[0]]
}

export function isLegendaryCreature(card: Pick<CommanderCandidate, 'typeLine' | 'faces'>) {
  return typeLines(card).some(
    (typeLine) => /\bLegendary\b/.test(typeLine) && /\bCreature\b/.test(typeLine),
  )
}

function hasEligibleLegendaryType(typeLine: string, hasPowerToughness: boolean) {
  return (
    /\bLegendary\b/.test(typeLine) &&
    (/\bCreature\b/.test(typeLine) ||
      /\bVehicle\b/.test(typeLine) ||
      (/\bSpacecraft\b/.test(typeLine) && hasPowerToughness))
  )
}

export function isCommanderCandidate(card: CommanderCandidate, format?: DeckFormat) {
  const hasPowerToughness = Boolean(card.power || card.toughness)
  if (format === 'brawl')
    return typeLines(card).some(
      (line) =>
        hasEligibleLegendaryType(line, hasPowerToughness) ||
        (/\bLegendary\b/.test(line) && /\bPlaneswalker\b/.test(line)),
    )
  const text =
    card.faces[0]?.detail ?? (card.faces.length ? card.detail.split('\n')[0] : card.detail)
  if (/can be your commander/i.test(text)) return true
  if (card.name === 'Grist, the Hunger Tide') return true
  return typeLines(card).some((typeLine) => hasEligibleLegendaryType(typeLine, hasPowerToughness))
}

export function commanderPromotionInfo<T extends CommanderCandidate>(
  candidate: CommanderCandidate,
  deck: T[],
  commanderColours: string[] = [],
  format?: DeckFormat,
): CommanderPromotionInfo<T> | null {
  if (!isCommanderCandidate(candidate, format)) return null
  return commandersPromotionInfo([candidate], deck, commanderColours)
}

/**
 * Whether `candidates` together, one commander or a partner pair, cover every colour the deck
 * and `commanderColours` need. Pair legality is the construction check's job, not this one's.
 */
export function commandersPromotionInfo<T extends CommanderCandidate>(
  candidates: CommanderCandidate[],
  deck: T[],
  commanderColours: string[] = [],
): CommanderPromotionInfo<T> {
  if ([...candidates, ...deck].some((card) => !card.colorIdentity))
    return {
      canPromote: false,
      missingColours: [],
      dependentCards: [],
      error: "Can't check this commander: colour identity is unknown. Refresh card data first.",
    }
  const candidateColours = new Set(candidates.flatMap((card) => cardColourIdentity(card)))
  const requiredColours = distinct([
    ...commanderColours,
    ...deck.flatMap((card) => cardColourIdentity(card)),
  ])
  const missingColours = requiredColours.filter((colour) => !candidateColours.has(colour))
  return {
    canPromote: missingColours.length === 0,
    missingColours,
    dependentCards: deck.filter((card) =>
      cardColourIdentity(card).some((colour) => missingColours.includes(colour)),
    ),
  }
}

export function missingColourNames(info: CommanderPromotionInfo<unknown>, joiner = 'and') {
  const names = info.missingColours.map(
    (colour) => colourNames[colour as (typeof manaColours)[number]] ?? colour,
  )
  if (names.length < 2) return names[0] ?? ''
  return `${names.slice(0, -1).join(', ')} ${joiner} ${names.at(-1)}`
}

export function commanderPromotionWarning(info: CommanderPromotionInfo<unknown>) {
  return info.error ?? `Can't be commander: not ${missingColourNames(info)}.`
}

export function promoteDeckCard(deck: DeckCard[], sideboard: DeckCard[], candidate: DeckCard) {
  return promoteDeckCards(deck, sideboard, [candidate])
}

/** Puts the commanders first, in order; a deck past 100 cards moves its last cards to the sideboard. */
export function promoteDeckCards(deck: DeckCard[], sideboard: DeckCard[], candidates: DeckCard[]) {
  const names = candidates.map(({ name }) => name)
  const nextDeck = [...candidates, ...deck.filter((card) => !names.includes(card.name))]
  const displaced = nextDeck.splice(100)
  return {
    deck: nextDeck,
    sideboard: [...displaced, ...sideboard.filter((card) => !names.includes(card.name))],
  }
}
