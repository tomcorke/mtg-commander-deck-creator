import {
  powerFilters,
  powerName,
  multipleTurns,
  gameChanger,
  permanentFastMana,
  guidance,
} from '../../domain/brackets.ts'
import { comboWins, comboLoopsOrLocks } from '../../domain/combo-index.ts'
import type { ReactNode } from 'react'
import type { TargetKey } from '../../deck-analysis.ts'

import { colourNames } from '../../domain/commander-catalog.ts'
import { cardNameKey, type DeckCard } from '../../domain/card-model.ts'
import { deckRiskIndicators, deckTagCoverage, winConditionCards } from '../../deck-review.ts'
import {
  analyseDeck,
  matchesCardType,
  curveBucket,
  isSnowManaSource,
  manaGuidanceSymbols,
  requiredPipsForCard,
  rolesForCard,
  targetKeys,
  targetLabels,
  type DeckTargets,
  type ManaGuidanceSymbol,
} from '../../deck-analysis.ts'
import { ManaSymbols } from '../../shared/ManaSymbols.tsx'
import { appTerms, opposingStrategyTerms } from '../../domain/glossary.ts'
import {
  defaultOpposingAnswerTarget,
  maxOpposingAnswerTarget,
  opposingAnswerCoverage,
  opposingAnswerTargetFor,
  normalizeOpposingStrategies,
} from '../../domain/opposing-strategies.ts'
import type {
  OpposingAnswerTargets,
  OpposingStrategy,
  PowerTarget,
} from '../../domain/recommendation-types.ts'
import { DeckCombos } from './DeckCombos.tsx'
import { useDeckCombos } from './useDeckCombos.ts'
import { ManaCurve } from './ManaCurve.tsx'
import { ReviewStatus } from './ReviewStatus.tsx'

type DeckOverviewProps = {
  deck: DeckCard[]
  sideboardCount: number
  commanderCount: number
  commanderColours: string[]
  theme: string
  activeSubThemes: string[]
  analysis: ReturnType<typeof analyseDeck>
  deckTargets: DeckTargets
  chooseDeckTarget: (key: TargetKey, value: number) => void
  displayedTypeCounts: readonly (readonly [string, number])[]
  selectManaValue: (value: number) => void
  selectCards: (label: string, cardNames: string[]) => void
  chooseTheme?: () => void
  /** Expected opponents (#503); Deck review counts answers to each. */
  opposingStrategies?: OpposingStrategy[]
  /** Edited answer targets (#565); missing strategies use the default. */
  opposingAnswerTargets?: OpposingAnswerTargets
  chooseOpposingAnswerTarget: (strategy: OpposingStrategy, value: number) => void
  chooseOpponents?: () => void
  /** Main-deck copies owned cards do not cover; absent without owned cards. */
  stillNeeded?: { count: number; show: () => void }
  powerTarget: PowerTarget
  openCard: (card: DeckCard) => void
  openCardByName: (name: string) => void
}

// Below this size a passing check says little, so success shows as neutral.
const earlyDeckSize = 60

function FilterButton({
  label,
  count,
  className = '',
  onClick,
  children,
}: {
  label: string
  count: number
  className?: string
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      className={`export deck-review-filter ${className}`}
      type="button"
      aria-label={`Show ${count} matching ${count === 1 ? 'card' : 'cards'} for ${label} in the deck list`}
      disabled={!count}
      onClick={onClick}
    >
      {children}
      <span className="deck-review-filter-action">Show {count} in deck</span>
    </button>
  )
}

/** The −/+ target control under a coverage row; `label` names what the target counts. */
function TargetStepper({
  label,
  value,
  max = 99,
  choose,
}: {
  label: string
  value: number
  max?: number
  choose: (value: number) => void
}) {
  return (
    <div className="deck-review-target">
      <span aria-hidden="true">Target</span>
      <span className="target-stepper">
        <button
          type="button"
          className="deck-add"
          aria-label={`One fewer ${label} target`}
          disabled={value <= 0}
          onClick={() => choose(value - 1)}
        >
          −
        </button>
        <input
          type="number"
          min="0"
          max={max}
          aria-label={`${label} target`}
          value={value}
          onChange={(event) => choose(Math.max(0, Number(event.target.value)))}
        />
        <button
          type="button"
          className="deck-add"
          aria-label={`One more ${label} target`}
          disabled={value >= max}
          onClick={() => choose(value + 1)}
        >
          +
        </button>
      </span>
    </div>
  )
}

const cardNames = (cards: DeckCard[]) => [...new Set(cards.map((card) => card.name))]
const comboDeckCards = (deck: DeckCard[], cards: { name: string; oracleId?: string }[]) => {
  const oracles = new Set(cards.map(({ oracleId }) => oracleId).filter(Boolean))
  const names = new Set(cards.map(({ name }) => cardNameKey(name)))
  return deck.filter(
    (card) => (card.oracleId && oracles.has(card.oracleId)) || names.has(cardNameKey(card.name)),
  )
}
const manaGuidanceName = (symbol: ManaGuidanceSymbol) =>
  symbol === 'C' ? 'Colourless' : symbol === 'S' ? 'Snow' : colourNames[symbol]

// eslint-disable-next-line max-lines-per-function, sonarjs/cognitive-complexity -- The overview markup remains one screen component; helpers remain checked.
export function DeckOverview({
  deck,
  sideboardCount,
  commanderCount,
  commanderColours,
  theme,
  activeSubThemes,
  analysis,
  deckTargets,
  chooseDeckTarget,
  displayedTypeCounts,
  selectManaValue,
  selectCards,
  chooseTheme,
  opposingStrategies = [],
  opposingAnswerTargets = {},
  chooseOpposingAnswerTarget,
  chooseOpponents,
  stillNeeded,
  powerTarget,
  openCard,
  openCardByName,
}: DeckOverviewProps) {
  const mainboard = deck.slice(commanderCount)
  const early = deck.length < earlyDeckSize
  const spellCount = analysis.curve.reduce(
    (sum, point) => sum + point.permanents + point.nonPermanents,
    0,
  )
  const expensiveCount = deck.filter(
    (card) => curveBucket(card) !== null && card.manaValue >= 5,
  ).length
  const selectedTags = [...new Set([theme, ...activeSubThemes].filter(Boolean))]
  const themeCoverage = deckTagCoverage(mainboard, selectedTags)
  const selectedCoverage = themeCoverage.filter(({ tag }) => selectedTags.includes(tag))
  const inferredCoverage = themeCoverage
    .filter(({ tag, cards }) => !selectedTags.includes(tag) && cards.length > 1)
    .sort((left, right) => right.cards.length - left.cards.length)
    .slice(0, 5)
  const identity = (['W', 'U', 'B', 'R', 'G'] as const).filter((colour) =>
    commanderColours.includes(colour),
  )
  const colourStats = manaGuidanceSymbols(identity).map((colour: ManaGuidanceSymbol) => {
    const sourceCards = deck.filter((card) =>
      colour === 'S' ? isSnowManaSource(card) : card.producedMana.includes(colour),
    )
    const requiredCardNames = new Set(
      deck.filter((card) => requiredPipsForCard(card, colour) > 0).map((card) => card.name),
    )
    const matchingCards = deck.filter(
      (card) => sourceCards.includes(card) || requiredCardNames.has(card.name),
    )
    const pips = analysis.required[colour]
    return { colour, pips, sourceCards, matchingCards }
  })
  const typeStats = displayedTypeCounts.map(([type, count]) => ({
    type,
    count,
    cards: deck.filter((card) => matchesCardType(card, type)),
  }))
  const roleStats = targetKeys.map((key) => ({
    key,
    cards: deck.filter((card) => rolesForCard(card).includes(key)),
    count: analysis.counts[key],
    target: deckTargets[key],
  }))
  const roleTargetsMet = roleStats.filter(({ count, target }) => count >= target).length
  const demandedColourStats = colourStats.filter(({ pips }) => pips > 0)
  const unsupportedColours = colourStats.filter(
    ({ pips, sourceCards }) => pips > 0 && sourceCards.length === 0,
  ).length
  const hasColourSignal = colourStats.some(({ pips, sourceCards }) => pips || sourceCards.length)
  const selectedTagsFound = selectedCoverage.filter(({ cards }) => cards.length > 0).length
  // Commanders count, as they do for roles.
  const answerCoverage = opposingAnswerCoverage(
    deck,
    normalizeOpposingStrategies(opposingStrategies),
  )
  const combos = useDeckCombos(deck, commanderCount, commanderColours)
  const twoCardCombos =
    combos.status === 'ready'
      ? combos.matches.included.filter(({ cards }) => cards.length === 2)
      : undefined
  const target = powerFilters(powerTarget)
  const changers = deck.filter(gameChanger)
  const fast = deck.filter(permanentFastMana)
  const unknown = deck.filter((card) => gameChanger(card) === undefined)
  const signals = deckRiskIndicators(deck)
  const issues = [
    target.total !== null && changers.length > target.total && 'Too many Game Changers',
    target.fast !== null && fast.length > target.fast && 'Permanent Fast Mana exceeds the target',
    target.denial && signals[0].cards.length > 0 && 'Check possible mass land denial',
    target.turns &&
      (signals[1].cards.length > 1 || signals[1].cards.some(multipleTurns)) &&
      'Check for multiple intentional extra turns',
    target.pairs &&
      twoCardCombos?.some(({ results }) => comboWins(results) || comboLoopsOrLocks(results)) &&
      'Check two-card loops, locks or wins',
  ].filter(Boolean)
  const riskIndicators: { label: string; cards: DeckCard[]; count?: number }[] = [
    { label: 'Game Changers', cards: changers },
    { label: 'Permanent Fast Mana', cards: fast },
    ...(unknown.length ? [{ label: 'Unknown Game Changer status', cards: unknown }] : []),
    ...signals,
    ...(twoCardCombos
      ? [
          {
            label: 'Two-card combos',
            count: twoCardCombos.length,
            cards: comboDeckCards(
              deck,
              twoCardCombos.flatMap(({ cards }) => cards),
            ),
          },
        ]
      : []),
    { label: 'Win-the-game text', cards: winConditionCards(deck) },
  ]
  const maxTypeCount = Math.max(1, ...typeStats.map(({ count }) => count))

  return (
    <section className="doctor-overview" aria-labelledby="deck-overview-title">
      <div className="doctor-section-heading">
        <div>
          <p className="eyebrow">Your deck</p>
          <h2 id="deck-overview-title">Deck overview</h2>
        </div>
      </div>
      <p className="deck-review-intro">
        {deck.length} / 100 main-deck cards, including{' '}
        {commanderCount === 2 ? 'both commanders' : 'the commander'}. {sideboardCount} sideboard{' '}
        {sideboardCount === 1 ? 'card' : 'cards'} excluded from analysis. Select any count to show
        matching cards in the deck list.
      </p>
      {early && (
        <p className="deck-review-early" role="note">
          Early checks only: the full review needs at least {earlyDeckSize} cards to mean much.
        </p>
      )}

      <div className="deck-review-grid">
        <section className="deck-review-section deck-review-overview">
          <h3>At a glance</h3>

          <div className="deck-review-findings">
            <div>
              <ReviewStatus
                early={early}
                kind={roleTargetsMet === targetKeys.length ? 'good' : 'attention'}
                label={roleTargetsMet === targetKeys.length ? 'On target' : 'Needs attention'}
              />
              <b>
                {roleTargetsMet} of {targetKeys.length} role targets met
              </b>
            </div>
            <div>
              <ReviewStatus
                early={early}
                kind={unsupportedColours ? 'attention' : hasColourSignal ? 'good' : 'neutral'}
                label={
                  unsupportedColours
                    ? 'Possible gap'
                    : hasColourSignal
                      ? 'Mana sources found'
                      : 'No mana costs to check'
                }
              />
              <b>
                {unsupportedColours} cost symbol{unsupportedColours === 1 ? '' : 's'} with no mana
                source
              </b>
            </div>
            <div>
              <ReviewStatus
                early={early}
                kind={
                  !selectedTags.length
                    ? 'neutral'
                    : selectedTagsFound === selectedTags.length
                      ? 'good'
                      : 'attention'
                }
                label={
                  !selectedTags.length
                    ? 'No theme selected'
                    : selectedTagsFound === selectedTags.length
                      ? 'Theme cards found'
                      : 'Check theme support'
                }
              />
              <b>
                {selectedTags.length
                  ? `${selectedTagsFound} of ${selectedTags.length} selected themes have cards`
                  : 'Choose a theme to check its cards'}
              </b>
              {!selectedTags.length && chooseTheme && (
                <button className="export" type="button" onClick={chooseTheme}>
                  Choose a theme
                </button>
              )}
            </div>
            {stillNeeded && (
              <div>
                <ReviewStatus
                  kind={stillNeeded.count ? 'neutral' : 'good'}
                  label={stillNeeded.count ? 'Cards to get' : 'All owned'}
                />
                <b>
                  {stillNeeded.count} main-deck card{stillNeeded.count === 1 ? '' : 's'} still
                  needed
                </b>
                {stillNeeded.count > 0 && (
                  <button className="export" type="button" onClick={stillNeeded.show}>
                    See still needed
                  </button>
                )}
              </div>
            )}
          </div>
        </section>

        <section className="deck-review-section">
          <h3>Mana-value curve</h3>
          <p>
            {spellCount} nonland spells · average mana value {analysis.averageManaValue.toFixed(1)}
            {' · '}
            {expensiveCount} cost 5 or more. Select a bar to highlight those cards in the deck list.
          </p>
          <ManaCurve
            analysis={analysis}
            commanders={deck.slice(0, commanderCount)}
            selected={null}
            onSelect={selectManaValue}
          />
        </section>

        <section className="deck-review-section">
          <h3>Role coverage</h3>
          <p>Adjust targets; select a row to highlight matching cards.</p>
          <div className="deck-review-role-list">
            {roleStats.map(({ key, cards, count, target }) => {
              const gap = Math.max(0, target - count)
              return (
                <div className="deck-review-role" key={key}>
                  <FilterButton
                    label={targetLabels[key]}
                    count={cards.length}
                    className="deck-review-role-filter"
                    onClick={() => selectCards(targetLabels[key], cardNames(cards))}
                  >
                    <span className="deck-review-row-heading">
                      <b>{targetLabels[key]}</b>
                      <strong>
                        {count} / {target}
                      </strong>
                    </span>
                    <span className="deck-review-ratio">
                      <i
                        style={{
                          width: `${Math.min(100, (count / Math.max(1, target)) * 100)}%`,
                        }}
                      />
                    </span>
                    <ReviewStatus
                      early={early}
                      kind={gap ? 'attention' : 'good'}
                      label={gap ? `${gap} below target` : 'Target met'}
                    />
                  </FilterButton>
                  <TargetStepper
                    label={targetLabels[key]}
                    value={target}
                    choose={(value) => chooseDeckTarget(key, value)}
                  />
                </div>
              )
            })}
          </div>
        </section>

        <section className="deck-review-section expected-opponents-review">
          <h3>{appTerms.expectedOpponents.term}</h3>
          <p>
            A heuristic: cards whose rules text reads as an answer to each strategy you expect to
            face. Targets start at an app estimate of {defaultOpposingAnswerTarget}; adjust them for
            the decks you meet most. Text matching can miss answers or count weak ones. Select a row
            to highlight matching cards.
          </p>
          {answerCoverage.length ? (
            <div className="deck-review-role-list">
              {answerCoverage.map(({ strategy, cards }) => {
                const { term, answers } = opposingStrategyTerms[strategy]
                const target = opposingAnswerTargetFor(opposingAnswerTargets, strategy)
                const gap = Math.max(0, target - cards.length)
                return (
                  <div className="deck-review-role" key={strategy}>
                    <FilterButton
                      label={`Answers to ${answers}`}
                      count={cards.length}
                      className="deck-review-role-filter deck-review-opponent-filter"
                      onClick={() => selectCards(`Answers to ${answers}`, cardNames(cards))}
                    >
                      <span className="deck-review-row-heading">
                        <b>{term}</b>
                        <strong>
                          {cards.length} / {target}
                        </strong>
                      </span>
                      <span className="deck-review-ratio">
                        <i
                          style={{
                            width: `${Math.min(100, (cards.length / Math.max(1, target)) * 100)}%`,
                          }}
                        />
                      </span>
                      <ReviewStatus
                        early={early}
                        kind={gap ? 'attention' : 'good'}
                        label={gap ? `${gap} below target` : 'Target met'}
                      />
                    </FilterButton>
                    <TargetStepper
                      label={`${term} answer`}
                      value={target}
                      max={maxOpposingAnswerTarget}
                      choose={(value) => chooseOpposingAnswerTarget(strategy, value)}
                    />
                  </div>
                )
              })}
            </div>
          ) : (
            <div className="deck-review-empty-action">
              <p className="deck-review-empty">No expected opponents chosen.</p>
              {chooseOpponents && (
                <button className="export" type="button" onClick={chooseOpponents}>
                  Choose expected opponents
                </button>
              )}
            </div>
          )}
        </section>

        <section className="deck-review-section">
          <h3>Mana costs</h3>
          <p>
            Counts include coloured, colourless, and snow symbols. Sources use reported mana output
            and snow type lines; they are clues, not draw odds. Select a row to highlight matching
            cards.
          </p>
          <div className="deck-review-colours">
            {demandedColourStats.map(({ colour, pips, sourceCards, matchingCards }) => (
              <FilterButton
                key={colour}
                label={`${manaGuidanceName(colour)} mana demand and sources`}
                count={matchingCards.length}
                className="deck-review-colour-filter"
                onClick={() =>
                  selectCards(
                    `${manaGuidanceName(colour)} mana demand and sources`,
                    cardNames(matchingCards),
                  )
                }
              >
                <span className="deck-review-colour-heading">
                  <ManaSymbols symbols={[colour]} />
                  <b>{manaGuidanceName(colour)}</b>
                  <ReviewStatus
                    early={early}
                    kind={
                      pips > 0 && sourceCards.length === 0
                        ? 'attention'
                        : pips > 0
                          ? 'good'
                          : 'neutral'
                    }
                    label={
                      pips > 0 && sourceCards.length === 0
                        ? 'No mana source'
                        : pips > 0
                          ? 'Mana sources found'
                          : 'No cost symbols'
                    }
                  />
                </span>
                <span className="deck-review-colour-counts">
                  <span>
                    <b>{pips}</b> symbols
                  </span>
                  <span>
                    <b>{sourceCards.length}</b> source cards
                  </span>
                </span>
              </FilterButton>
            ))}
          </div>
        </section>

        <section className="deck-review-section">
          <h3>Theme and mechanics</h3>
          <p>Cards matching your themes and mechanics.</p>
          {[...selectedCoverage, ...inferredCoverage].length ? (
            <div className="deck-review-tags">
              {[...selectedCoverage, ...inferredCoverage].map(({ tag, cards }) => {
                const selected = selectedTags.includes(tag)
                const kind = selected ? (cards.length ? 'good' : 'attention') : 'neutral'
                // The first selected theme leads, as on Start; later ones are extra themes.
                const label = !selected
                  ? 'Also found in deck'
                  : tag === selectedTags[0]
                    ? appTerms.theme.term
                    : appTerms.extraTheme.term
                return (
                  <FilterButton
                    key={tag}
                    label={tag}
                    count={cards.length}
                    className="deck-review-tag-filter"
                    onClick={() => selectCards(tag, cardNames(cards))}
                  >
                    <span className="deck-review-tag-kind">{label}</span>
                    <span className="deck-review-tag-heading">
                      <b>{tag}</b>
                      <ReviewStatus
                        early={early}
                        kind={kind}
                        label={
                          selected ? (cards.length ? 'Matches found' : 'No matches') : 'Detected'
                        }
                      />
                    </span>
                    <span className="deck-review-tag-count">{cards.length} matching cards</span>
                  </FilterButton>
                )
              })}
            </div>
          ) : (
            <p className="deck-review-empty">No matching themes or mechanics found.</p>
          )}
        </section>

        <section className="deck-review-section">
          <h3>Card-type distribution</h3>
          <p>
            A card may count under more than one type. Select a row to highlight matching cards.
          </p>
          <div className="deck-review-types">
            {typeStats
              .filter(({ count }) => count > 0)
              .map(({ type, count, cards }) => (
                <FilterButton
                  key={type}
                  label={`${type} type`}
                  count={cards.length}
                  className="deck-review-type-filter"
                  onClick={() => selectCards(`${type} type`, cardNames(cards))}
                >
                  <span className="deck-review-row-heading">
                    <b>{type}</b>
                    <strong>{count}</strong>
                  </span>
                  <span className="deck-review-ratio">
                    <i style={{ width: `${(count / maxTypeCount) * 100}%` }} />
                  </span>
                </FilterButton>
              ))}
          </div>
        </section>
        <section className="deck-review-section">
          <h3>Play experience signals · {powerName(powerTarget)}</h3>
          <p>{guidance(powerTarget)}</p>
          {issues.length > 0 && (
            <p>
              <strong>{issues.join('. ')}.</strong>
            </p>
          )}
          <p>
            Card text and Commander Spellbook can miss effects and cannot determine intent. Check
            repeatable extra turns and discuss exceptions before playing.{' '}
            {twoCardCombos
              ? 'Two-card matches include other outcomes.'
              : combos.status === 'loading'
                ? 'Combo checks are loading.'
                : 'Combo checks are unavailable.'}
          </p>
          <div className="deck-review-types">
            {riskIndicators.map(({ label, cards, count = cards.length }) => (
              <FilterButton
                key={label}
                label={label}
                count={cards.length}
                className="deck-review-type-filter"
                onClick={() => selectCards(label, cardNames(cards))}
              >
                <span className="deck-review-row-heading">
                  <b>{label}</b>
                  <strong>{count}</strong>
                </span>
              </FilterButton>
            ))}
          </div>
        </section>
      </div>
      <DeckCombos
        state={combos}
        deck={deck}
        powerTarget={powerTarget}
        selectCards={selectCards}
        openCard={openCard}
        openCardByName={openCardByName}
      />
    </section>
  )
}
