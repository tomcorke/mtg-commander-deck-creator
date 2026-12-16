import { brackets, extraTurn, gameChanger, permanentFastMana, openPower } from './brackets.ts'
import { gameChangersAtLimit } from './play-style.ts'
import type { BuilderState } from './builder-state.ts'

type PoolSettings = Pick<
  BuilderState,
  | 'commander'
  | 'powerTarget'
  | 'maxPrice'
  | 'excludeGameChangers'
  | 'limitGameChangers'
  | 'excludeTutors'
  | 'excludeExtraTurns'
  | 'excludeUnreleased'
  | 'theme'
  | 'activeSubThemes'
  | 'collectionMode'
  | 'collectionSets'
  | 'deck'
  | 'ownershipMode'
  | 'ownedRevision'
>

/** Settings that decide which cards are fetched; other settings only re-rank the pool. */
export function builderPoolKey(settings: Partial<PoolSettings>) {
  const deck = settings.deck ?? []
  const target = settings.powerTarget && brackets[settings.powerTarget]
  return JSON.stringify([
    target && target.total > 0 && deck.filter(gameChanger).length >= target.total,
    target && target.fast > 0 && deck.filter(permanentFastMana).length >= target.fast,
    !openPower(settings.powerTarget) && deck.some(extraTurn),
    settings.commander,
    settings.powerTarget,
    settings.maxPrice ?? null,
    settings.excludeGameChangers ||
      Boolean(settings.limitGameChangers && gameChangersAtLimit(settings.deck ?? [])),
    settings.excludeTutors,
    settings.excludeExtraTurns,
    settings.excludeUnreleased,
    settings.theme,
    [...(settings.activeSubThemes ?? [])].sort(),
    settings.collectionMode ?? 'none',
    [...(settings.collectionSets ?? [])].sort(),
    // Owned only adds every owned card to the pool, so a new owned list rebuilds it.
    settings.ownershipMode === 'only' ? `only:${settings.ownedRevision ?? ''}` : 'any',
  ])
}
