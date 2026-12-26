export type DeckFormat = 'commander' | 'brawl'

export function commanderScope(format: DeckFormat = 'commander') {
  return format === 'brawl'
    ? 'legal:brawl t:legendary (t:creature or t:planeswalker)'
    : 'is:commander legal:commander'
}
