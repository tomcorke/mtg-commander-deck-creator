import { useEffect, useState, type Dispatch, type SetStateAction } from 'react'
import { useDialogFocus } from '../../shared/hooks.ts'

import type { SavedDeck } from '../../deck-state.ts'
import { ModalCloseButton } from '../../shared/CardDetails.tsx'
import { CardReference } from '../../shared/CardReference.tsx'
import { ManaSymbols } from '../../shared/ManaSymbols.tsx'
import { SmallCardImage } from '../../shared/SmallCardImage.tsx'
import type { DeckCard } from '../../domain/card-model.ts'
import { commanderLabel } from '../../domain/commander-catalog.ts'
import type { AutosavedDraft, DeckWorkspace } from '../../autosaves.ts'
import { confirmDialog } from '../../shared/ConfirmDialog.tsx'
import { DraftSavedTime } from './WorkspaceNotice.tsx'

// Identity as icons only; the symbols' alt text carries the colour names.
function CommanderLine({ card, openCard }: { card: DeckCard; openCard: (card: DeckCard) => void }) {
  return (
    <span className="saved-deck-commander">
      <CardReference card={card} onOpen={() => openCard(card)} />
      {card.colorIdentity && (
        <span className="saved-deck-identity">
          <ManaSymbols symbols={card.colorIdentity.length ? card.colorIdentity : ['C']} />
        </span>
      )}
    </span>
  )
}

type SavedDecksModalProps = {
  show: boolean
  showBuilder: boolean
  workspace: DeckWorkspace
  autosave: ReturnType<DeckWorkspace['getSnapshot']>
  loadAutosave: (draft: AutosavedDraft) => void
  openCard: (card: DeckCard) => void
  loading: boolean
  commander: string
  deckName: string
  setDeckName: (value: string) => void
  storeDeck: (overwrite?: boolean) => void
  deckNameDuplicate: boolean
  activeSavedDeck: SavedDeck | undefined
  savedDeckChanged: boolean
  activeDeckDelta: { added: number; removed: number } | null
  savedDecks: SavedDeck[]
  pendingSavedDeckRemoval: string
  setPendingSavedDeckRemoval: Dispatch<SetStateAction<string>>
  loadSavedDeck: (saved: SavedDeck) => void
  removeSavedDeck: (saved: SavedDeck) => void
  closeModal: () => void
}

// eslint-disable-next-line max-lines-per-function -- The saved-decks workflow markup stays together.
export function SavedDecksModal({
  show,
  showBuilder,
  workspace,
  autosave,
  loadAutosave,
  openCard,
  loading,
  commander,
  deckName,
  setDeckName,
  storeDeck,
  deckNameDuplicate,
  activeSavedDeck,
  savedDeckChanged,
  activeDeckDelta,
  savedDecks,
  pendingSavedDeckRemoval,
  setPendingSavedDeckRemoval,
  loadSavedDeck,
  removeSavedDeck,
  closeModal,
}: SavedDecksModalProps) {
  const dialog = useDialogFocus(show, closeModal)
  const [retentionResult, setRetentionResult] = useState('')
  async function applyLimits(values: FormData) {
    setRetentionResult('')
    const limits = {
      maxCount: Number(values.get('maxCount')),
      maxAgeDays: Number(values.get('maxAgeDays')),
    }
    const count = await workspace.previewRetention(limits)
    if (
      count &&
      !(await confirmDialog({
        title: `Delete ${count} inactive draft${count === 1 ? '' : 's'}?`,
        message: `Applying these limits deletes ${count === 1 ? 'it' : 'them'}. Manual saves and decks open in tabs are kept.`,
        confirmLabel: `Delete ${count} draft${count === 1 ? '' : 's'}`,
      }))
    )
      return
    const removed = await workspace.setRetention(limits)
    if (removed !== undefined)
      setRetentionResult(
        `Limits applied. Deleted ${removed} inactive draft${removed === 1 ? '' : 's'}.`,
      )
  }
  useEffect(() => {
    if (!show) return
    void workspace.refresh()
  }, [show, workspace])
  if (!show) return null
  const overwritesActive =
    activeSavedDeck?.name.toLocaleLowerCase() === deckName.trim().toLocaleLowerCase()

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeModal()
      }}
    >
      <section
        className="export-modal saved-decks-modal"
        {...dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="saved-decks-title"
      >
        <div className="export-heading">
          <div>
            <p className="eyebrow">Local decks</p>
            <h2 id="saved-decks-title">Drafts and saved decks</h2>
          </div>
          <ModalCloseButton onClick={() => closeModal()} label="Close saved decks" />
        </div>
        <h3 className="draft-section-title">Autosaved drafts</h3>
        {autosave.drafts.length > 0 && (
          <p className="draft-help">
            Opening a draft makes a separate copy in this tab; edits do not change the original.
          </p>
        )}
        <div className="saved-deck-list autosaved-draft-list">
          {autosave.drafts.map((draft) => {
            const openInTab = draft.id === autosave.id || autosave.activeIds.includes(draft.id)
            return (
              <article key={draft.id}>
                <button
                  className="saved-deck-art"
                  type="button"
                  tabIndex={-1}
                  aria-hidden="true"
                  onClick={() => openCard(draft.state.deck[0])}
                >
                  <SmallCardImage image={draft.state.deck[0].image} placement="reference" />
                </button>
                <div className="saved-deck-details">
                  {draft.name && draft.name !== commanderLabel(draft.state.commander) && (
                    <b>{draft.name}</b>
                  )}
                  <CommanderLine card={draft.state.deck[0]} openCard={openCard} />
                  <p className="saved-deck-meta">
                    {draft.id === autosave.id ? (
                      <span className="saved-deck-badge">Editing in this tab</span>
                    ) : (
                      autosave.activeIds.includes(draft.id) && (
                        <span className="saved-deck-badge" title="Opening makes a copy">
                          Open in another tab
                        </span>
                      )
                    )}
                    <small>
                      {draft.state.deckFormat === 'brawl' && 'Arena Brawl - '}
                      {draft.state.deck.length}/100 cards · Saved{' '}
                      <DraftSavedTime updatedAt={draft.updatedAt} />
                    </small>
                    {draft.state.deck.length > 1 && (
                      <span className="saved-deck-last">
                        <small>· Last added</small>{' '}
                        <CardReference
                          card={draft.state.deck.at(-1)!}
                          onOpen={() => openCard(draft.state.deck.at(-1)!)}
                        />
                      </span>
                    )}
                  </p>
                </div>
                {(!showBuilder || draft.id !== autosave.id) && (
                  <button
                    className="export saved-deck-load"
                    type="button"
                    disabled={loading || autosave.busy}
                    onClick={() => loadAutosave(draft)}
                  >
                    Open in this tab
                  </button>
                )}
                <span className="saved-deck-delete-wrap">
                  <button
                    type="button"
                    className={`danger saved-deck-delete ${pendingSavedDeckRemoval === `draft:${draft.id}` ? 'confirm' : ''}`}
                    disabled={!autosave.cleanupAvailable || autosave.busy || openInTab}
                    aria-describedby={openInTab ? `draft-open-${draft.id}` : undefined}
                    onClick={() => {
                      if (pendingSavedDeckRemoval !== `draft:${draft.id}`) {
                        setPendingSavedDeckRemoval(`draft:${draft.id}`)
                        return
                      }
                      setPendingSavedDeckRemoval('')
                      // The asynchronous delete disables this button; focus a stable control first.
                      dialog.ref.current?.querySelector<HTMLButtonElement>('.modal-close')?.focus()
                      void workspace.deleteDraft(draft)
                    }}
                    aria-label={`${pendingSavedDeckRemoval === `draft:${draft.id}` ? 'Confirm deletion of' : 'Delete'} draft ${draft.name || commanderLabel(draft.state.commander)}`}
                  >
                    {pendingSavedDeckRemoval === `draft:${draft.id}` ? 'Confirm' : 'Delete'}
                  </button>
                  {pendingSavedDeckRemoval === `draft:${draft.id}` && !openInTab && (
                    <span className="action-help end saved-delete-confirm" role="tooltip">
                      Click again to delete
                    </span>
                  )}
                  {openInTab && (
                    <span
                      className="action-help end saved-delete-confirm"
                      role="tooltip"
                      id={`draft-open-${draft.id}`}
                    >
                      Decks open in a tab cannot be deleted
                    </span>
                  )}
                </span>
              </article>
            )
          })}
        </div>
        {!autosave.drafts.length && (
          <p className="saved-decks-empty">
            No autosaved drafts yet. Choose a commander and the deck autosaves here as you build.
          </p>
        )}
        {autosave.draftDeleteError && (
          <p className="draft-help" role="status">
            {autosave.draftDeleteError}
          </p>
        )}
        <h3 className="draft-section-title">Manual saves</h3>
        {commander && (
          <>
            <form
              className="save-deck-form"
              onSubmit={async (event) => {
                event.preventDefault()
                if (
                  deckNameDuplicate &&
                  !(await confirmDialog({
                    title: `Overwrite "${deckName.trim()}"?`,
                    message: 'This replaces the deck in that manual save.',
                    confirmLabel: 'Overwrite',
                  }))
                )
                  return
                storeDeck(deckNameDuplicate)
              }}
            >
              <label>
                <span className="sr-only">Deck name</span>
                <input
                  className="clearable-input"
                  value={deckName}
                  onChange={(event) => setDeckName(event.target.value)}
                  aria-label="Deck name"
                  aria-describedby={deckNameDuplicate ? 'deck-name-warning' : undefined}
                />
                <button
                  type="button"
                  className="clear-deck-name"
                  onClick={() => setDeckName('')}
                  aria-label="Clear deck name"
                >
                  ×
                </button>
                {deckNameDuplicate && (
                  <small id="deck-name-warning" className="deck-name-warning">
                    A save already uses this name. Overwrite it to replace its deck.
                  </small>
                )}
              </label>
              <button className="primary" disabled={!deckName.trim()}>
                {overwritesActive || deckNameDuplicate ? 'Overwrite save' : 'Save deck'}
              </button>
            </form>
            {activeSavedDeck && overwritesActive && savedDeckChanged && (
              <p className="overwrite-notice">
                This will overwrite <b>{activeSavedDeck.name}</b> with{' '}
                <span className="delta-added">+{activeDeckDelta?.added} added</span> and{' '}
                <span className="delta-removed">−{activeDeckDelta?.removed} removed</span>.
              </p>
            )}
          </>
        )}
        <div className="saved-deck-list">
          {savedDecks.map((saved) => (
            <article key={saved.id}>
              <button
                className="saved-deck-art"
                type="button"
                tabIndex={-1}
                aria-hidden="true"
                onClick={() => openCard(saved.state.deck[0])}
              >
                <SmallCardImage image={saved.state.deck[0].image} placement="reference" />
              </button>
              <div className="saved-deck-details">
                {saved.name !== commanderLabel(saved.state.commander) && <b>{saved.name}</b>}
                <CommanderLine card={saved.state.deck[0]} openCard={openCard} />
                <small>
                  {saved.state.deckFormat === 'brawl' && 'Arena Brawl - '}
                  {saved.state.deck.length}/100 cards · Updated{' '}
                  <DraftSavedTime updatedAt={saved.updatedAt} />
                </small>
              </div>
              <button
                className="export saved-deck-load"
                type="button"
                disabled={loading || autosave.busy}
                onClick={() => loadSavedDeck(saved)}
              >
                Load
              </button>
              <span className="saved-deck-delete-wrap">
                <button
                  type="button"
                  className={`danger saved-deck-delete ${pendingSavedDeckRemoval === saved.id ? 'confirm' : ''}`}
                  onClick={() => {
                    if (pendingSavedDeckRemoval !== saved.id) {
                      setPendingSavedDeckRemoval(saved.id)
                      return
                    }
                    dialog.ref.current?.querySelector<HTMLButtonElement>('.modal-close')?.focus()
                    removeSavedDeck(saved)
                  }}
                  aria-label={
                    pendingSavedDeckRemoval === saved.id
                      ? `Confirm deletion of ${saved.name}`
                      : `Delete ${saved.name}`
                  }
                >
                  {pendingSavedDeckRemoval === saved.id ? 'Confirm' : 'Delete'}
                </button>
                {pendingSavedDeckRemoval === saved.id && (
                  <span className="action-help end saved-delete-confirm" role="tooltip">
                    Click again to delete
                  </span>
                )}
              </span>
            </article>
          ))}
        </div>
        {!savedDecks.length && (
          <p className="saved-decks-empty">
            {commander
              ? 'No saved decks yet. Name this deck above and save it to keep a copy.'
              : 'No saved decks yet. Choose a commander, then save the deck here.'}
          </p>
        )}
        <details className="autosave-retention-settings">
          <summary>Autosave limits</summary>
          <form
            className="autosave-retention"
            key={`${autosave.retention.maxCount}:${autosave.retention.maxAgeDays}`}
            onSubmit={(event) => {
              event.preventDefault()
              const values = new FormData(event.currentTarget)
              void applyLimits(values)
            }}
          >
            <div>
              <label>
                Maximum drafts
                <input
                  className="clearable-input"
                  type="number"
                  min="1"
                  max="200"
                  step="1"
                  required
                  name="maxCount"
                  defaultValue={autosave.retention.maxCount}
                  disabled={!autosave.cleanupAvailable}
                />
              </label>
              <label>
                Age limit (days)
                <input
                  className="clearable-input"
                  type="number"
                  min="1"
                  max="365"
                  step="1"
                  required
                  name="maxAgeDays"
                  defaultValue={autosave.retention.maxAgeDays}
                  disabled={!autosave.cleanupAvailable}
                />
              </label>
              <button
                className="export saved-deck-load"
                disabled={!autosave.cleanupAvailable || autosave.busy}
              >
                Apply limits
              </button>
            </div>
            <p className="draft-help">
              Limits remove only inactive drafts. Decks open in any tab and manual saves are kept,
              even above the maximum.
            </p>
            {retentionResult && (
              <p className="draft-help" role="status">
                {retentionResult}
              </p>
            )}
            {!autosave.cleanupAvailable && (
              <p className="draft-help">
                Automatic cleanup is off because this browser cannot detect live workspaces safely.
              </p>
            )}
          </form>
        </details>
      </section>
    </div>
  )
}
