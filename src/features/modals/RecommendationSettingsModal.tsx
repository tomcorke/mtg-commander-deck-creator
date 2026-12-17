import {
  targets,
  powerChoice,
  powerFilters,
  editFilters,
  powerName,
} from '../../domain/brackets.ts'
import type { BuilderSettings } from '../../domain/builder-state.ts'
import { type Dispatch, type SetStateAction, useEffect } from 'react'
import { useDialogFocus } from '../../shared/hooks.ts'

import { ModalCloseButton } from '../../shared/CardDetails.tsx'
import { SetPicker } from '../../shared/SetPicker.tsx'
import type { ScryfallSet } from '../../domain/card-model.ts'
import { onlyModeMinimumPool, type SetPickerRow } from '../../domain/set-picker.ts'
import { normalizeMaxPrice } from '../../domain/recommendation-tuning.ts'
import {
  appTerms,
  formatTerms,
  opposingStrategyTerms,
  optionHelp,
  powerTerms,
  priorityLabels,
  priorityTerms,
} from '../../domain/glossary.ts'
import { priceSourceNote } from '../../domain/deck-price.ts'
import type { CollectionMode, RecommendationStyle } from '../../recommendations.ts'
import {
  opposingStrategies,
  type PowerTarget,
  type Bracket,
  type PowerFilters,
  type OpposingStrategy,
} from '../../domain/recommendation-types.ts'
import {
  describeOwnedCards,
  ownershipModeLabels,
  ownershipModes,
  type OwnedCardList,
  type OwnershipMode,
} from '../../domain/owned-cards.ts'

const filterRows = [
  [
    'total',
    0,
    'exclude-game-changers',
    'Exclude Game Changers',
    formatTerms.gameChanger.definition,
  ],
  [
    'total',
    3,
    'limit-game-changers',
    'Limit to 3 Game Changers',
    'Stop recommending Game Changers once the main deck has three.',
  ],
  [
    'total',
    6,
    'limit-six',
    'Limit to 6 Game Changers',
    'Stop recommending Game Changers once the main deck has six.',
  ],
  [
    'fast',
    0,
    'exclude-fast',
    'Exclude Permanent Fast Mana',
    'Exclude the Permanent Fast Mana subset of Game Changers.',
  ],
  [
    'fast',
    3,
    'limit-fast',
    'Limit Permanent Fast Mana to 3',
    'These cards also count toward the Game Changer limit.',
  ],
  [
    'denial',
    true,
    'exclude-denial',
    'Exclude possible mass land denial',
    'Screen for effects that destroy or restrict lands on a large scale.',
  ],
  [
    'turns',
    true,
    'limit-turns',
    'Limit to one extra turn',
    'Allow one detected extra-turn card and exclude effects that explicitly grant multiple turns. Reuse needs a manual check.',
  ],
  [
    'pairs',
    true,
    'exclude-pairs',
    'Exclude known two-card combos',
    'Skip cards that complete a two-card loop, lock or win found in available Commander Spellbook data.',
  ],
] as const

function BracketFilters({
  target,
  choose,
}: {
  target: PowerTarget
  choose: (value: PowerTarget) => void
}) {
  const choice = powerChoice(target)
  const filters = powerFilters(target)
  const required = powerFilters(choice === 'custom' ? 'unlimited' : choice)
  const restricted = choice !== 'custom' && choice !== 'unlimited'
  return (
    <fieldset>
      <legend>Recommendation limits</legend>
      {restricted && (
        <p className="bracket-warning" id="bracket-warning" role="status">
          Marked filters are active to match {powerName(target)}. Turning one off switches Power to
          Custom and keeps the other filters.
        </p>
      )}
      {filterRows.map(([key, value, id, label, description]) => {
        const checked = filters[key] === value
        const marked = checked && required[key] === value
        if (typeof value === 'number' && Number(filters[key] ?? Infinity) < value) return null
        function toggle() {
          const next: PowerFilters = { ...filters }
          if (key === 'total' || key === 'fast') {
            next[key] = checked ? (marked ? null : required[key]) : Number(value)
          } else next[key] = !checked
          choose(editFilters(target, next).powerTarget)
        }
        return (
          <div className="recommendation-setting-toggle" key={id}>
            <label htmlFor={id}>
              <input
                type="checkbox"
                id={id}
                checked={checked}
                onChange={toggle}
                aria-describedby={marked ? 'bracket-warning' : undefined}
              />{' '}
              {label}
            </label>
            <SettingHelp id={id + '-help'} label={label} description={description} />
            {marked && <small className="bracket-marker">{powerName(target)}</small>}
          </div>
        )
      })}
      <p className="settings-help">
        These filters guide recommendations. Card text and combo data can miss effects. Check
        repeated extra turns, intended combos and game pace with your group.
      </p>
    </fieldset>
  )
}

type SettingHelpProps = {
  id: string
  label: string
  description: string
}

function SettingHelp({ id, label, description }: SettingHelpProps) {
  return (
    <span className="setting-help-wrap">
      <button
        type="button"
        className="setting-help-button"
        aria-label={`Explain ${label}`}
        aria-describedby={id}
      >
        ?
      </button>
      <span className="action-help setting-help-popover" id={id} role="tooltip">
        {description}
      </span>
    </span>
  )
}

type RecommendationSettingsModalProps = {
  show: boolean
  chooseOptions: (settings: Partial<BuilderSettings>) => void
  focusSets?: boolean
  recommendationStyle: RecommendationStyle
  chooseRecommendationStyle: (value: RecommendationStyle) => void
  powerTarget: PowerTarget
  choosePowerTarget: (value: PowerTarget) => void
  maxPrice: number | null
  chooseMaxPrice: (value: number | null) => void
  deckBudget: number | null
  includeCreature: boolean
  opposingStrategies: OpposingStrategy[]
  collectionSearch: string
  setCollectionSearch: Dispatch<SetStateAction<string>>
  collectionSets: string[]
  toggleCollectionSet: (code: string) => void
  /** Sets chosen while browsing commanders; never applied here without an explicit click. */
  browsingSets: string[]
  collectionSetLabel: (code: string) => string
  setOptions: ScryfallSet[]
  setRows: SetPickerRow[]
  showSupplementalSets: boolean
  setShowSupplementalSets: Dispatch<SetStateAction<boolean>>
  collectionMode: CollectionMode
  chooseCollectionMode: (value: CollectionMode) => void
  collectionBrowserState: 'idle' | 'loading' | 'error'
  browseCollection: () => void
  collectionError: string
  collectionPoolSize: number | null
  ownershipMode: OwnershipMode
  ownedCardList: OwnedCardList | null
  openOwnedCards: () => void
  excludeTutors: boolean
  excludeExtraTurns: boolean
  excludeUnreleased: boolean
  recommendationOptionsChanged: boolean
  recommendationSettingsSummary: string
  closeModal: () => void
}

// eslint-disable-next-line max-lines-per-function -- The settings form markup stays together.
export function RecommendationSettingsModal({
  show,
  chooseOptions,
  focusSets = false,
  recommendationStyle,
  chooseRecommendationStyle,
  powerTarget,
  choosePowerTarget,
  maxPrice,
  chooseMaxPrice,
  deckBudget,
  includeCreature,
  opposingStrategies: expectedOpponents,
  collectionSearch,
  setCollectionSearch,
  collectionSets,
  toggleCollectionSet,
  browsingSets,
  collectionSetLabel,
  setOptions,
  setRows,
  showSupplementalSets,
  setShowSupplementalSets,
  collectionMode,
  chooseCollectionMode,
  collectionBrowserState,
  browseCollection,
  collectionError,
  collectionPoolSize,
  ownershipMode,
  ownedCardList,
  openOwnedCards,
  excludeTutors,
  excludeExtraTurns,
  excludeUnreleased,
  recommendationOptionsChanged,
  recommendationSettingsSummary,
  closeModal,
}: RecommendationSettingsModalProps) {
  const dialog = useDialogFocus(show, closeModal)
  useEffect(() => {
    if (!show || !focusSets) return
    const sets = document.getElementById('recommendation-sets')
    sets?.scrollIntoView({ block: 'start' })
    sets?.focus()
  }, [show, focusSets])
  if (!show) return null
  const choice = powerChoice(powerTarget)
  const smallOnlyPool =
    collectionMode === 'only' &&
    collectionSets.length > 0 &&
    collectionPoolSize !== null &&
    collectionPoolSize < onlyModeMinimumPool

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeModal()
      }}
    >
      <section
        className="export-modal recommendation-settings-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="recommendation-settings-title"
        ref={dialog.ref}
        onKeyDown={dialog.onKeyDown}
      >
        <div className="export-heading">
          <div>
            <p className="eyebrow">Recommendation preferences</p>
            <h2 id="recommendation-settings-title">Recommendation settings</h2>
            <details className="recommendation-disclosure">
              <summary>How recommendations work</summary>
              <p className="settings-help">
                Priority controls ranking, not deck legality. Power, price, and exclusions filter
                the cards offered; a deck budget only moves cards that would exceed it later. No
                setting guarantees a bracket or competitive strength.
              </p>
            </details>
          </div>
          <ModalCloseButton onClick={() => closeModal()} label="Close recommendation settings" />
        </div>
        <div className="recommendation-options recommendation-settings-form">
          <div className="recommendation-setting">
            <label htmlFor="recommendation-style">Priority</label>
            <select
              id="recommendation-style"
              value={recommendationStyle}
              onChange={(event) =>
                chooseRecommendationStyle(event.target.value as RecommendationStyle)
              }
            >
              {(['thematic', 'balanced', 'competitive', 'fun'] as const).map((priority) => (
                <option key={priority} value={priority}>
                  {priorityLabels[priority]}
                </option>
              ))}
            </select>
            <SettingHelp
              id="recommendation-style-help"
              label="Priority"
              description={optionHelp(priorityTerms)}
            />
          </div>
          <div className="recommendation-setting">
            <label htmlFor="power-target">Power</label>
            <select
              id="power-target"
              value={choice}
              onChange={(event) =>
                choosePowerTarget(
                  event.target.value === 'custom'
                    ? editFilters(powerTarget, powerFilters(powerTarget), true).powerTarget
                    : (event.target.value as Bracket),
                )
              }
            >
              <option value="custom">Custom</option>
              {targets.map((power) => (
                <option key={power} value={power}>
                  {powerTerms[power].term} ({powerTerms[power].bracketHint})
                </option>
              ))}
            </select>
            <SettingHelp
              id="power-target-help"
              label="Power"
              description={
                choice === 'custom'
                  ? 'Choose your own limits below. Ranking keeps the pace of the last bracket you selected.'
                  : powerTerms[choice].definition + ' Stricter filters below still apply.'
              }
            />
          </div>
          <BracketFilters target={powerTarget} choose={choosePowerTarget} />
          <div className="recommendation-setting">
            <label htmlFor="max-price">Max price per card</label>
            <span className="price-limit-input">
              <span aria-hidden="true">$</span>
              <input
                id="max-price"
                type="number"
                min="0"
                step="0.01"
                value={maxPrice ?? ''}
                placeholder="No limit"
                onChange={(event) => chooseMaxPrice(normalizeMaxPrice(event.target.value))}
                aria-describedby="max-price-help"
              />
            </span>
            <SettingHelp
              id="max-price-help"
              label="Max price per card"
              description="Limits recommendations by their displayed US dollar price. Leave empty for no limit. Cards without a price are still offered."
            />
          </div>
          <div className="recommendation-setting">
            <label htmlFor="deck-budget">Deck budget</label>
            <span className="price-limit-input">
              <span aria-hidden="true">$</span>
              <input
                id="deck-budget"
                type="number"
                min="0"
                step="1"
                value={deckBudget ?? ''}
                placeholder="No budget"
                onChange={(event) =>
                  chooseOptions({ deckBudget: normalizeMaxPrice(event.target.value) })
                }
                aria-describedby="deck-budget-help"
              />
            </span>
            <SettingHelp
              id="deck-budget-help"
              label="Deck budget"
              description={`Recommendations that would take the main deck past this total come later. ${priceSourceNote}`}
            />
          </div>
          <div className="recommendation-setting-toggle">
            <label htmlFor="include-creature">
              <input
                id="include-creature"
                type="checkbox"
                checked={includeCreature}
                onChange={(event) => {
                  chooseOptions({ includeCreature: event.target.checked })
                }}
              />{' '}
              Include a creature when possible
            </label>
            <SettingHelp
              id="include-creature-help"
              label="Include a creature when possible"
              description="Keeps a creature in each recommendation batch when one is available. Turn it off for a deck that does not need creatures."
            />
          </div>
          <fieldset className="expected-opponents">
            <legend>
              <span>{appTerms.expectedOpponents.term}</span>
              <SettingHelp
                id="expected-opponents-help"
                label={appTerms.expectedOpponents.term}
                description={appTerms.expectedOpponents.definition}
              />
            </legend>
            <p className="collection-picker-help">
              A heuristic: recommendations favour cards whose rules text reads as an answer, and
              Deck review counts them.
            </p>
            {opposingStrategies.map((strategy) => (
              <div className="recommendation-setting-toggle" key={strategy}>
                <label htmlFor={`expected-opponent-${strategy}`}>
                  <input
                    id={`expected-opponent-${strategy}`}
                    type="checkbox"
                    checked={expectedOpponents.includes(strategy)}
                    onChange={(event) =>
                      chooseOptions({
                        // Canonical order, so the saved list and summaries never depend on clicks.
                        opposingStrategies: opposingStrategies.filter((item) =>
                          item === strategy
                            ? event.target.checked
                            : expectedOpponents.includes(item),
                        ),
                      })
                    }
                  />{' '}
                  {opposingStrategyTerms[strategy].term}
                </label>
                <SettingHelp
                  id={`expected-opponent-${strategy}-help`}
                  label={opposingStrategyTerms[strategy].term}
                  description={`Answers counted: ${opposingStrategyTerms[strategy].definition.charAt(0).toLowerCase()}${opposingStrategyTerms[strategy].definition.slice(1)} Matched from rules text, so some answers are missed.`}
                />
              </div>
            ))}
          </fieldset>
          <fieldset className="collection-picker">
            <legend>
              <span>Owned cards</span>
              <SettingHelp
                id="owned-cards-help"
                label="Owned cards"
                description="Cards you own, imported from a list or collection CSV and kept only in this browser. Ownership is by card name, whatever the printing."
              />
            </legend>
            <p className="collection-picker-help">
              {ownedCardList
                ? `${describeOwnedCards(ownedCardList)} saved in this browser.`
                : 'Import the cards you own to prefer them or build only from them.'}
            </p>
            <div className="collection-affinity-actions">
              <div className="collection-mode-setting">
                <label htmlFor="ownership-mode">Use</label>
                <select
                  id="ownership-mode"
                  aria-label="Use owned cards"
                  value={ownedCardList ? ownershipMode : 'ignore'}
                  disabled={!ownedCardList}
                  onChange={(event) =>
                    chooseOptions({ ownershipMode: event.target.value as OwnershipMode })
                  }
                >
                  {ownershipModes.map((mode) => (
                    <option key={mode} value={mode}>
                      {ownershipModeLabels[mode]}
                    </option>
                  ))}
                </select>
                <SettingHelp
                  id="ownership-mode-help"
                  label="Owned card matching"
                  description="Prefer ranks owned cards first. Owned only offers nothing else: it adds every owned card in your commander’s colours and removes the rest."
                />
              </div>
              <button type="button" className="compact-action" onClick={openOwnedCards}>
                {ownedCardList ? 'View or import owned cards' : 'Import owned cards'}
              </button>
            </div>
          </fieldset>
          <fieldset id="recommendation-sets" className="collection-picker" tabIndex={-1}>
            <legend>
              <span>Sets to build from</span>
              <SettingHelp
                id="collection-affinity-help"
                label="Sets to build from"
                description="Tick sets you own or want to play. Prefer ranks their cards first; Only limits recommendations to them."
              />
            </legend>
            <p className="collection-picker-help">
              Tick sets here, or use “Prefer this set” in any card’s printing details.
            </p>
            {(() => {
              const missing = browsingSets.filter((code) => !collectionSets.includes(code))
              return missing.length > 0 ? (
                <p className="collection-picker-help" role="note">
                  You browsed commanders in {missing.map(collectionSetLabel).join(', ')}. Those sets
                  are not applied to recommendations unless you add them.{' '}
                  <button
                    type="button"
                    className="compact-action"
                    onClick={() => missing.forEach(toggleCollectionSet)}
                  >
                    Add {missing.length === 1 ? 'this set' : 'these sets'}
                  </button>
                </p>
              ) : null
            })()}
            <div className="collection-set-controls">
              <SetPicker
                query={collectionSearch}
                setQuery={setCollectionSearch}
                showSupplemental={showSupplementalSets}
                setShowSupplemental={setShowSupplementalSets}
                setOptions={setOptions}
                rows={setRows}
                selected={collectionSets}
                toggle={toggleCollectionSet}
                label={collectionSetLabel}
                emptySelection="No sets selected. Recommendations draw from every set."
              />
              <div className="collection-affinity-actions">
                <div className="collection-mode-setting">
                  <label htmlFor="collection-mode">Use</label>
                  <select
                    id="collection-mode"
                    value={collectionMode}
                    disabled={!collectionSets.length}
                    onChange={(event) => chooseCollectionMode(event.target.value as CollectionMode)}
                  >
                    <option value="none">Every set (clear selection)</option>
                    <option value="prefer">Prefer these sets</option>
                    <option value="only">Only these sets</option>
                  </select>
                  <SettingHelp
                    id="collection-mode-help"
                    label="Set matching"
                    description="Prefer ranks cards from the selected sets first. Only removes cards from every other set."
                  />
                </div>
                <button
                  type="button"
                  className="compact-action"
                  disabled={!collectionSets.length || collectionBrowserState === 'loading'}
                  onClick={() => {
                    closeModal()
                    void browseCollection()
                  }}
                >
                  {collectionBrowserState === 'loading' ? 'Loading cards…' : 'Browse these cards'}
                </button>
              </div>
            </div>
            {collectionSets.length > 0 && (
              <p className="collection-pool" role="status">
                {collectionPoolSize === null
                  ? 'Counting legal cards…'
                  : `${collectionPoolSize.toLocaleString()} legal ${collectionPoolSize === 1 ? 'card' : 'cards'} for this commander in the selected sets.`}
              </p>
            )}
            {smallOnlyPool && (
              <p className="collection-pool-warning" role="alert">
                Only these sets leaves too few cards to finish a 100-card deck with room to choose.
                Add more sets or switch to Prefer.
              </p>
            )}
            {collectionError && (
              <small className="form-error" role="alert">
                {collectionError}
              </small>
            )}
          </fieldset>
          <fieldset>
            <legend>Other recommendation filters</legend>
            <div className="recommendation-setting-toggle">
              <label htmlFor="exclude-tutors">
                <input
                  id="exclude-tutors"
                  type="checkbox"
                  checked={excludeTutors}
                  onChange={(event) => {
                    chooseOptions({ excludeTutors: event.target.checked })
                  }}
                />{' '}
                Exclude tutors (preference)
              </label>
              <SettingHelp
                id="exclude-tutors-help"
                label="Exclude tutors (preference)"
                description="Personal preference, not a Commander Bracket restriction. Wizards removed tutor restrictions in October 2025. This filter uses card tags and text."
              />
            </div>
            <div className="recommendation-setting-toggle">
              <label htmlFor="exclude-extra-turns">
                <input
                  id="exclude-extra-turns"
                  type="checkbox"
                  checked={excludeExtraTurns}
                  onChange={(event) => {
                    chooseOptions({ excludeExtraTurns: event.target.checked })
                  }}
                />{' '}
                Exclude extra turns (preference)
              </label>
              <SettingHelp
                id="exclude-extra-turns-help"
                label="Exclude extra turns (preference)"
                description="Personal preference. Removes cards identified as granting extra turns; this does not analyse quantity, chaining, loops, or intent."
              />
            </div>
            <div className="recommendation-setting-toggle">
              <label htmlFor="exclude-unreleased">
                <input
                  id="exclude-unreleased"
                  type="checkbox"
                  checked={excludeUnreleased}
                  onChange={(event) => {
                    chooseOptions({ excludeUnreleased: event.target.checked })
                  }}
                />{' '}
                Exclude unreleased cards (preference)
              </label>
              <SettingHelp
                id="exclude-unreleased-help"
                label="Exclude unreleased cards (preference)"
                description="Removes cards that are not released yet."
              />
            </div>
          </fieldset>
        </div>
        <div className="export-actions recommendation-settings-actions">
          <p>
            <span>{recommendationSettingsSummary}</span>
            {/* Stays mounted so screen readers announce the text when it appears. */}
            <span role="status">
              {recommendationOptionsChanged && 'Changes apply when you close settings.'}
            </span>
          </p>
          <button type="button" className="primary" onClick={() => closeModal()}>
            Done
          </button>
        </div>
      </section>
    </div>
  )
}
