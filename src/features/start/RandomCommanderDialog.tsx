import { type DeckFormat } from '../../domain/deck-format.ts'
import { useEffect, useRef, useState } from 'react'

import type { CommanderLimit } from '../../app/useOwnedCardsState.ts'
import { fetchRandomScryfallCommander } from '../../adapters/scryfall.ts'
import { toDeckCard, type DeckCard, type ScryfallCard } from '../../domain/card-model.ts'
import {
  discoverCommanders,
  discoveredCards,
  pickRandomCommander,
} from '../../domain/commander-discovery.ts'
import type { OwnedQuantities } from '../../domain/owned-cards.ts'
import { commanderConstructionError } from '../../domain/commander-construction.ts'
import { commanderKey } from '../../domain/commander-catalog.ts'
import { CardDetailContent } from '../../shared/CardDetailContent.tsx'
import { ModalCloseButton } from '../../shared/CardDetails.tsx'
import { CardReference } from '../../shared/CardReference.tsx'
import { useDialogFocus } from '../../shared/hooks.ts'
import { IncludeUnownedButton, OwnedCommandersOption } from '../../shared/OwnedCommanders.tsx'
import { IdentifiedThemes } from '../../shared/IdentifiedThemes.tsx'

/** The Start screen's filtered results, offered when any commander filter is set (#486). */
export type FilteredCommanders = {
  summary: string
  status: 'loading' | 'idle' | 'error'
  cards: readonly ScryfallCard[]
  /** Scryfall's page limit cut the results short, so only the loaded matches can be drawn. */
  more: boolean
}

type Source = 'all' | 'filters'

/** "your 12 filtered results", or "your first 175…" when Scryfall's page limit cut them short. */
function filteredScope({ status, cards, more }: FilteredCommanders) {
  if (status !== 'idle' || !cards.length) return 'your filtered results'
  const count = cards.length
  return `your ${more ? 'first ' : ''}${count} filtered result${count === 1 ? '' : 's'}`
}

const drawOwned = async (
  owned: OwnedQuantities,
  previous?: string,
  signal?: AbortSignal,
  deckFormat?: DeckFormat,
) =>
  pickRandomCommander(
    discoveredCards(
      await discoverCommanders({ theme: '', colours: [], search: '', owned, deckFormat }, signal),
    ),
    previous,
  )

/** One draw at a time: from `pool`, else from `owned` cards, else from every commander via Scryfall. */
function useRandomCommander(
  pool: FilteredCommanders | undefined,
  owned?: OwnedQuantities,
  deckFormat?: DeckFormat,
) {
  const [card, setCard] = useState<DeckCard | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [roll, setRoll] = useState(0)
  const previous = useRef<string | undefined>(undefined)
  const poolStatus = pool?.status
  const cards = pool?.cards
  useEffect(() => {
    // Filtered results still loading or failed: the draw waits, and the render reports why.
    if (poolStatus && poolStatus !== 'idle') return
    const controller = new AbortController()
    const draw = cards
      ? Promise.resolve(pickRandomCommander(cards, previous.current))
      : owned
        ? drawOwned(owned, previous.current, controller.signal, deckFormat)
        : fetchRandomScryfallCommander(previous.current, controller.signal, fetch, deckFormat)
    void draw
      .then((result) => {
        if (controller.signal.aborted) return
        if (!result) return setCard(null)
        previous.current = result.oracle_id
        const converted = toDeckCard(result)
        if (commanderConstructionError([converted], deckFormat))
          throw new Error('This commander is not supported by the builder. Please re-roll.')
        setCard(converted)
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted)
          setError(reason instanceof Error ? reason.message : 'Random commander unavailable.')
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [roll, poolStatus, cards, owned, deckFormat])
  /** Clears the shown commander and draws again; a changed `pool` takes effect with it. */
  const reRoll = () => {
    setLoading(true)
    setCard(null)
    setError('')
    setRoll((value) => value + 1)
  }
  return {
    // A pool that is reloading may no longer hold the last draw.
    card: poolStatus === 'loading' ? null : card,
    loading: poolStatus === 'loading' || (poolStatus !== 'error' && loading),
    error:
      poolStatus === 'error'
        ? 'Your filtered results are unavailable. Draw from all commanders instead.'
        : error,
    reRoll,
  }
}

/** All commanders or the Start filters, shown only when a filter is set, plus what the draw covers. */
function DrawSource({
  filtered,
  source,
  owned,
  disabled,
  choose,
}: {
  filtered?: FilteredCommanders
  source: Source
  owned: boolean
  disabled: boolean
  choose: (source: Source) => void
}) {
  return (
    <>
      {filtered && (
        <div className="add-zone-toggle" role="group" aria-label="Draw from">
          <span>Draw from</span>
          {(
            [
              ['all', owned ? 'All owned commanders' : 'All commanders'],
              ['filters', 'My filters'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={source === value}
              disabled={disabled}
              onClick={() => choose(value)}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      <p>
        {filtered && source === 'filters'
          ? `Discover a commander from ${filteredScope(filtered)}: ${filtered.summary}.`
          : `Discover a commander ${owned ? 'you own ' : ''}from all colours and themes, independent of your search filters.`}
      </p>
    </>
  )
}

function NoMatches({
  source,
  owned,
  drawFromAll,
  includeUnowned,
}: {
  source: Source
  owned: boolean
  drawFromAll: () => void
  includeUnowned: () => void
}) {
  if (owned)
    return (
      <div className="empty random-commander-empty" role="status">
        <h3>
          {source === 'filters'
            ? 'No commanders you own match your filters'
            : 'None of your owned cards can be your commander'}
        </h3>
        <p>
          {source === 'filters'
            ? 'Draw from all your owned commanders, or include commanders you don’t own.'
            : 'Include commanders you don’t own to draw from every commander.'}
        </p>
        <div className="commander-widen-actions">
          {source === 'filters' && (
            <button className="export" type="button" onClick={drawFromAll}>
              Draw from all owned commanders
            </button>
          )}
          <IncludeUnownedButton onClick={includeUnowned} />
        </div>
      </div>
    )
  return (
    <div className="empty random-commander-empty" role="status">
      <h3>No commanders match your filters</h3>
      <p>Draw from all commanders, or close this and change your filters.</p>
      <button className="export" type="button" onClick={drawFromAll}>
        Draw from all commanders
      </button>
    </div>
  )
}

function SelectionStatus({ error, selecting }: { error: string; selecting: boolean }) {
  return (
    <>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {selecting && <p role="status">Selecting commander…</p>}
    </>
  )
}

/** Selecting the shown commander; the dialog closes once the builder accepts it. */
function useSelectCommander(
  card: DeckCard | null,
  loading: boolean,
  chooseCommander: (name: string) => Promise<boolean>,
  onClose: () => void,
) {
  const [selecting, setSelecting] = useState(false)
  const [selectionError, setSelectionError] = useState('')
  const select = async () => {
    if (!card || loading || selecting) return
    setSelecting(true)
    setSelectionError('')
    try {
      if (await chooseCommander(commanderKey([card.name]))) onClose()
      else setSelectionError('Could not select this commander. Please try again.')
    } catch {
      setSelectionError('Could not select this commander. Please try again.')
    } finally {
      setSelecting(false)
    }
  }
  return { select, selecting, selectionError, setSelectionError }
}

/** The dialog's draw: its source and owned limit, either of which draws again, and the selection. */
function useDraw({
  filtered,
  limit,
  deckFormat,
  chooseCommander,
  onClose,
}: {
  filtered?: FilteredCommanders
  deckFormat?: DeckFormat
  limit: CommanderLimit
  chooseCommander: (name: string) => Promise<boolean>
  onClose: () => void
}) {
  const [source, setSource] = useState<Source>('all')
  const pool = source === 'filters' ? filtered : undefined
  const { card, loading, error, reRoll } = useRandomCommander(pool, limit.owned, deckFormat)
  const selection = useSelectCommander(card, loading, chooseCommander, onClose)
  const draw = () => {
    selection.setSelectionError('')
    reRoll()
  }
  return {
    source,
    draw,
    chooseSource: (next: Source) => {
      if (next === source) return
      setSource(next)
      draw()
    },
    chooseLimit: (active: boolean) => {
      limit.setActive(active)
      draw()
    },
    noMatches: !loading && !card && !error,
    card,
    loading,
    error,
    selection,
  }
}

export function RandomCommanderDialog({
  onClose,
  chooseCommander,
  openCard,
  filtered,
  limit,
  deckFormat,
}: {
  onClose: () => void
  chooseCommander: (name: string) => Promise<boolean>
  openCard: (card: DeckCard) => void
  /** Absent when no Start filter is set: the draw is then always from every commander. */
  filtered?: FilteredCommanders
  deckFormat?: DeckFormat
  limit: CommanderLimit
}) {
  const { source, draw, chooseSource, chooseLimit, noMatches, card, loading, error, selection } =
    useDraw({ filtered, limit, deckFormat, chooseCommander, onClose })
  const { select, selecting, selectionError } = selection
  const close = () => {
    if (!selecting) onClose()
  }
  const dialog = useDialogFocus(true, close)

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close()
      }}
    >
      <section
        className="export-modal deck-card-modal random-commander-modal"
        {...dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="random-commander-heading"
      >
        <div className="export-heading">
          <h2 id="random-commander-heading">Random commander</h2>
          <ModalCloseButton label="Cancel random commander" onClick={close} disabled={selecting} />
        </div>
        <DrawSource
          filtered={filtered}
          source={source}
          owned={limit.active}
          disabled={selecting}
          choose={chooseSource}
        />
        <OwnedCommandersOption limit={limit} onChange={chooseLimit} disabled={selecting} />
        {loading && <p role="status">Finding a random commander…</p>}
        {noMatches && (
          <NoMatches
            source={source}
            owned={limit.active}
            drawFromAll={() => chooseSource('all')}
            includeUnowned={() => chooseLimit(false)}
          />
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {card && (
          <CardDetailContent
            card={card}
            titleId="random-commander-title"
            title={<CardReference card={card} onOpen={() => openCard(card)} />}
          >
            <IdentifiedThemes card={card} />
          </CardDetailContent>
        )}
        <SelectionStatus error={selectionError} selecting={selecting} />
        <div className="export-actions deck-card-modal-actions">
          <button className="export" type="button" onClick={close} disabled={selecting}>
            Cancel
          </button>
          <button
            className="export"
            type="button"
            disabled={loading || selecting || noMatches}
            onClick={draw}
          >
            Re-roll
          </button>
          <button
            className="primary"
            type="button"
            disabled={!card || loading || selecting}
            onClick={() => void select()}
          >
            Select and continue
          </button>
        </div>
      </section>
    </div>
  )
}
