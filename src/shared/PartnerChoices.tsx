import type { ReactNode } from 'react'

import { commanderPageSize, type usePartnerDiscovery } from '../app/useCommanderDiscovery.ts'
import { toDeckCard, type DeckCard, type ScryfallCard } from '../domain/card-model.ts'
import { pairingLabel } from '../domain/commander-pairing.ts'
import type { CommanderLimit } from '../app/useOwnedCardsState.ts'
import { CommanderChoiceTile, CommanderTilePlaceholders } from './CommanderChoice.tsx'
import { ManaSymbols } from './ManaSymbols.tsx'
import { IncludeUnownedButton, OwnedCommandersOption } from './OwnedCommanders.tsx'
import { Pagination } from './Pagination.tsx'

/**
 * Legal second commanders for one commander: a count line, the tile grid and its pages. Each tile
 * shows the pair's combined colour identity. Shared by Start's partner step and Change commander.
 */
export function PartnerChoices({
  first,
  discovery,
  openCard,
  action,
  note,
  selected,
  limit,
  chooseLimit = limit.setActive,
  disabled,
}: {
  first: ScryfallCard
  discovery: ReturnType<typeof usePartnerDiscovery>
  openCard: (card: DeckCard) => void
  action: (card: ScryfallCard) => ReactNode
  note?: (card: ScryfallCard) => ReactNode
  selected?: string
  limit: CommanderLimit
  chooseLimit?: (active: boolean) => void
  disabled?: boolean
}) {
  const leader = toDeckCard(first)
  const together = (card: ScryfallCard) =>
    ['W', 'U', 'B', 'R', 'G'].filter(
      (colour) => first.color_identity.includes(colour) || card.color_identity.includes(colour),
    )
  return (
    <>
      <OwnedCommandersOption limit={limit} onChange={chooseLimit} disabled={disabled} />
      <p className="change-commander-count" role="status">
        {discovery.status === 'loading' && 'Finding legal partners…'}
        {discovery.status === 'idle' &&
          discovery.count > 0 &&
          `${discovery.count}${discovery.more ? ' loaded' : ''} legal ${discovery.count === 1 ? 'partner' : 'partners'} for ${pairingLabel(leader)}`}
      </p>
      <div className="commander-grid" aria-busy={discovery.status === 'loading'}>
        {discovery.status === 'loading' && <CommanderTilePlaceholders />}
        {discovery.suggestions.map(({ card }) => (
          <CommanderChoiceTile
            key={card.oracle_id ?? card.name}
            selected={selected === card.name}
            card={card}
            openCard={openCard}
            action={action(card)}
            note={
              <>
                <p className="partner-identity">
                  Together{' '}
                  {together(card).length ? <ManaSymbols symbols={together(card)} /> : 'colourless'}
                </p>
                {note?.(card)}
              </>
            }
          />
        ))}
      </div>
      {discovery.status === 'error' && (
        <p className="form-error discovery-error" role="alert">
          {discovery.error} Skip the partner, or reload the page.
        </p>
      )}
      {discovery.status === 'idle' && !discovery.count && (
        <div className="discovery-status">
          <p role="status">
            {limit.active
              ? 'You own no legal partner for this commander. Include commanders you don’t own, or skip to lead alone.'
              : 'No legal partners found. Skip to lead alone.'}
          </p>
          {limit.active && <IncludeUnownedButton onClick={() => chooseLimit(false)} />}
        </div>
      )}
      {discovery.status === 'idle' && (
        <Pagination
          label="Partner result pages"
          noun="partners"
          count={discovery.count}
          pageSize={commanderPageSize}
          page={discovery.page}
          onPage={discovery.setPage}
          partial={discovery.more}
        />
      )}
    </>
  )
}
