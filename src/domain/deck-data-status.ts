import { type DeckFormat } from './deck-format.ts'
import type { ComboLink } from './combo-index.ts'
import { completesPair, gameChanger, targetError } from './brackets.ts'
import type { PowerTarget } from './recommendation-types.ts'
import type { Card, DeckCard } from './card-model.ts'
import { cardConstructionError, commanderConstructionError } from './commander-construction.ts'
import { commanderNames } from './commander-catalog.ts'
import { cardDataKey } from './current-card-data.ts'

export function recommendationDataError(
  card: DeckCard,
  deck: DeckCard[],
  colours: string[],
  excludeGameChangers: boolean,
  target?: PowerTarget,
  main = deck,
  links?: ComboLink[],
  format?: DeckFormat,
) {
  const construction = cardConstructionError(card, deck, colours, format)
  if (construction) return construction
  if (excludeGameChangers && gameChanger(card) !== false)
    return gameChanger(card)
      ? 'Game Changers are excluded by your recommendation settings.'
      : 'Game Changer status is unknown.'
  if (completesPair(card, main, target, links))
    return 'Completes a known two-card loop, lock or win.'
  return targetError(card, main, target)
}

export function deckDataStatus(
  deck: DeckCard[],
  commander: string,
  queue: Card[],
  sideboard: DeckCard[],
  deferred: { card: Card }[],
  format?: DeckFormat,
) {
  const commanders = deck.slice(0, commanderNames(commander).length)
  const identity = [...new Set(commanders.flatMap((card) => card.colorIdentity ?? []))]
  const commanderError = commanderConstructionError(commanders, format)
  const errors = deck.flatMap((card, index) => {
    const error = cardConstructionError(card, deck.slice(0, index), identity, format)
    return error ? [{ card, message: error }] : []
  })
  if (format === 'brawl' && sideboard.length)
    errors.push({ card: sideboard[0], message: 'Arena Brawl decks cannot have a sideboard.' })
  const named = commanders.find((card) => commanderError.startsWith(`${card.name}: `))
  if (named) errors.unshift({ card: named, message: commanderError.slice(named.name.length + 2) })
  else if (commanderError && deck[0]) errors.unshift({ card: deck[0], message: commanderError })
  const cards = [...deck, ...sideboard, ...queue, ...deferred.map(({ card }) => card)]
  const unique = [...new Map(cards.map((card) => [cardDataKey(card), card])).values()]
  const warnings = unique.flatMap((card) => {
    const error = cardConstructionError(card, [], identity, format)
    const policy = gameChanger(card) === undefined ? 'Game Changer status is unknown.' : ''
    return [error, policy, ...(card.dataWarnings ?? [])]
      .filter(Boolean)
      .map((message) => ({ card, message }))
  })
  // One row per card: its distinct messages joined.
  const byName = new Map<string, { card: Card | DeckCard; messages: Set<string> }>()
  for (const { card, message } of [...errors, ...warnings]) {
    const entry = byName.get(card.name) ?? { card, messages: new Set<string>() }
    entry.messages.add(message)
    byName.set(card.name, entry)
  }
  const notices = [...byName.values()].map(({ card, messages }) => ({
    card,
    message: [...messages].join(' '),
  }))
  return {
    deckComplete: deck.length === 100 && !commanderError && !errors.length,
    cardDataNotices: notices,
    cardDataPending: cards.some((card) => card.dataStatus === 'pending'),
  }
}
