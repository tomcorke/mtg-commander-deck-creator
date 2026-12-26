export type DeckFormat = 'commander' | 'brawl'

export function commanderScope(format: DeckFormat = 'commander') {
  return format === 'brawl' ? 'is:brawler legal:brawl' : 'is:commander legal:commander'
}
