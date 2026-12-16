import { targets, brackets, guidance } from './brackets.ts'
import type { OpposingStrategy, PowerTarget, RecommendationStyle } from './recommendation-types.ts'

/**
 * The one source for the app's player-facing terms: role labels, Priority and Power options,
 * bracket terms and the Commander primer all read their names and definitions from here.
 * See CONTEXT.md for the kinds of domain claim.
 */
export type ClaimKind = 'rule' | 'policy' | 'heuristic' | 'app'

export type GlossaryEntry = {
  term: string
  definition: string
  kind: ClaimKind
  /** Shown to players beside rule and policy claims. */
  citation?: string
  /** The mtg-knowledge-base topic that supports a rule or policy claim. */
  source?: string
}

export const claimKindLabels: Record<ClaimKind, string> = {
  rule: 'Rule',
  policy: 'Policy',
  heuristic: 'Heuristic',
  app: 'App setting',
}

const rules = 'mtg-knowledge-base knowledge/topics/commander/rules.md (checked 2026-10-03)'
const policy = 'mtg-knowledge-base knowledge/topics/commander/format-policy.md (December 2026)'
const policyCitation = 'Wizards Commander Brackets beta, 14 December 2026'

/** Commander rules and policy, for the primer. */
export const formatTerms = {
  commander: {
    term: 'Commander',
    definition:
      'The legendary creature, or other card the rules allow, that leads your deck. It starts in the command zone, so you can cast it every game.',
    kind: 'rule',
    citation: 'Comprehensive Rules 903.3, 903.6',
    source: rules,
  },
  deckSize: {
    term: '100 cards',
    definition:
      'A deck is exactly 100 cards, including the commander. With two partner commanders, 98 cards remain.',
    kind: 'rule',
    citation: 'Comprehensive Rules 903.5a, 702.124b',
    source: rules,
  },
  singleton: {
    term: 'Singleton',
    definition:
      'Only one copy of each card, apart from basic lands and cards whose text allows more.',
    kind: 'rule',
    citation: 'Comprehensive Rules 903.5b',
    source: rules,
  },
  colourIdentity: {
    term: 'Colour identity',
    definition:
      "The colours of the mana symbols in a card's cost and rules text (not reminder text), plus any colour indicator or colour-setting ability. Every card's colour identity must fit within your commander's.",
    kind: 'rule',
    citation: 'Comprehensive Rules 903.4, 903.5c',
    source: rules,
  },
  bracket: {
    term: 'Brackets',
    definition:
      'Choose an experience for your table from Exhibition, Battlecruiser, Clash, High-Power and Unlimited. Agree on exceptions before playing. A deck list alone cannot determine its bracket.',
    kind: 'policy',
    citation: policyCitation,
    source: policy,
  },
  gameChanger: {
    term: 'Game Changers',
    definition:
      'Brackets 1 and 2 expect none. Clash allows three and excludes Permanent Fast Mana. High-Power allows six, including at most three from that category. Unlimited has no cap.',
    kind: 'policy',
    citation: policyCitation,
    source: policy,
  },
  twoCardCombos: {
    term: 'Two-card combos',
    definition:
      'Brackets 1 through 3 avoid intentional two-card loops, locks and wins at any speed. Count a required commander as a piece.',
    kind: 'policy',
    citation: policyCitation,
    source: policy,
  },
  knownCombos: {
    term: 'Known combos',
    definition:
      'Combos from Commander Spellbook, a community database. A listed combo is not a bracket rating, and a deck can hold combos it does not list.',
    kind: 'app',
  },
} satisfies Record<string, GlossaryEntry>

/** Deck roles. Detection and default counts are heuristics; see docs/domain/heuristics.md. */
export const roleTerms = {
  lands: {
    term: 'Lands',
    definition: 'Your main source of mana, so you can cast a spell every turn.',
    kind: 'heuristic',
  },
  ramp: {
    term: 'Ramp',
    definition: 'Extra mana from mana rocks, mana creatures or spells that fetch lands.',
    kind: 'heuristic',
  },
  draw: {
    term: 'Card draw',
    definition: 'Cards that draw more cards, so you do not run out of things to do.',
    kind: 'heuristic',
  },
  removal: {
    term: 'Targeted removal',
    definition: 'Answers to one threat: destroy, exile, bounce or counter it.',
    kind: 'heuristic',
  },
  wipes: {
    term: 'Board wipes',
    definition: 'Cards that clear many creatures or permanents at once when you fall behind.',
    kind: 'heuristic',
  },
} satisfies Record<string, GlossaryEntry>

/**
 * Expected opponents (#503). Each definition says which answers the rules-text heuristic looks
 * for; see docs/domain/heuristics.md. `answers` completes "Answers …" in offer labels.
 */
export const opposingStrategyTerms: Record<OpposingStrategy, GlossaryEntry & { answers: string }> =
  {
    graveyard: {
      term: 'Graveyard decks',
      answers: 'graveyard decks',
      definition:
        'Cards that exile graveyards or stop cards being cast or put into play from them.',
      kind: 'heuristic',
    },
    artifacts: {
      term: 'Artifact decks',
      answers: 'artifact decks',
      definition:
        'Cards that destroy or exile artifacts or any nonland permanent, or stop artifact abilities.',
      kind: 'heuristic',
    },
    tokens: {
      term: 'Token decks',
      answers: 'token decks',
      definition:
        'Board wipes, and cards that shrink or remove every creature or token an opponent controls.',
      kind: 'heuristic',
    },
    combo: {
      term: 'Combo decks',
      answers: 'combo decks',
      definition:
        'Counterspells, and cards that stop searches, triggers, activated abilities or a second spell each turn.',
      kind: 'heuristic',
    },
    'big-creatures': {
      term: 'Big creatures',
      answers: 'big creatures',
      definition:
        'Cards that destroy, exile, steal or pacify a creature whatever its size, or make a player sacrifice one.',
      kind: 'heuristic',
    },
    spellslinger: {
      term: 'Spellslinger decks',
      answers: 'spellslinger decks',
      definition:
        'Counterspells for instants and sorceries, taxes on noncreature spells, and limits on spells each turn.',
      kind: 'heuristic',
    },
  }

export const priorityTerms: Record<RecommendationStyle, GlossaryEntry> = {
  thematic: {
    term: 'Theme first',
    definition: 'Favours your theme and selected sets.',
    kind: 'app',
  },
  balanced: { term: 'Balanced', definition: 'Mixes theme and deck needs.', kind: 'app' },
  competitive: {
    term: 'Deck needs first',
    definition: 'Favours missing roles and mana fit.',
    kind: 'app',
  },
  fun: { term: 'Surprise me', definition: 'Boosts interesting new picks.', kind: 'app' },
}

export const powerTerms = Object.fromEntries(
  targets.map((target, index) => [
    target,
    {
      term: brackets[target].name,
      definition: brackets[target].intent + ' ' + guidance(target),
      kind: 'app',
      bracketHint: 'Bracket ' + (index + 1),
    },
  ]),
) as Record<PowerTarget, GlossaryEntry & { bracketHint: string }>

/** App concepts named in the builder. */
export const appTerms = {
  batch: {
    term: 'Batch',
    definition:
      'A group of up to four recommended cards. Add puts a card in your deck, Later saves it for a future batch, and Ignore stops recommending it.',
    kind: 'app',
  },
  theme: {
    term: 'Theme',
    definition:
      'Your deck’s main plan, such as Tokens or Dragons. Recommendations favour cards that fit it.',
    kind: 'app',
  },
  extraTheme: {
    term: 'Extra theme',
    definition:
      'Up to two more themes after the first, such as a creature type or mechanic. Recommendations mix them in.',
    kind: 'app',
  },
  suggestedTheme: {
    term: 'Suggested theme',
    definition:
      'A theme that several recently added cards share. Use adds it as a theme; Dismiss hides it until more cards match.',
    kind: 'heuristic',
  },
  themeCards: {
    term: 'Theme cards',
    definition:
      'Main-deck cards whose text or type line matches your theme. Text matching can miss or over-count cards, and the starting target is an app estimate, not a rule.',
    kind: 'heuristic',
  },
  genericPick: {
    term: 'Generic pick',
    definition:
      'In Theme first, an offer whose text and type line match none of your themes. Text matching can miss cards that do support a theme; the mark is not a quality verdict.',
    kind: 'heuristic',
  },
  themeAlternative: {
    term: 'On-theme alternative',
    definition:
      'A queued or Later card shown beside a generic pick because it has the same detected role and matches one of your themes. Both checks read card text, so it may not do the job as well.',
    kind: 'heuristic',
  },
  favouriteHold: {
    term: 'Theme favourites on hold',
    definition:
      'Cards in at least half of this commander’s EDHREC decks that match your theme but wait behind other offers: a creature whose cost the deck cannot yet support, a card over your deck budget, or one above your price limit. Inclusion counts how often decks play a card, not how good it is.',
    kind: 'heuristic',
  },
  landPlan: {
    term: 'Land plan',
    definition:
      'Nonbasic lands Choose lands and a starting deck pick by detected role: fixing first, then roles your deck earned, then utility and big mana, within a cap by colour count. Reasons quote the text that matched, not how well the land does the job.',
    kind: 'heuristic',
  },
  priority: {
    term: 'Priority',
    definition:
      'How recommendations are ranked. It never changes what the deck may legally include.',
    kind: 'app',
  },
  power: {
    term: 'Power',
    definition:
      'Which strength filters and pace preferences recommendations use. It is not a bracket verdict.',
    kind: 'app',
  },
  expectedOpponents: {
    term: 'Expected opponents',
    definition:
      'Strategies you expect to face. Recommendations favour cards whose rules text reads as an answer to them, and Deck review counts those answers. Text matching can miss answers or count weak ones, and the target is an app estimate.',
    kind: 'heuristic',
  },
} satisfies Record<string, GlossaryEntry>

const labels = <K extends string>(entries: Record<K, GlossaryEntry>) =>
  Object.fromEntries(
    Object.entries<GlossaryEntry>(entries).map(([key, { term }]) => [key, term]),
  ) as Record<K, string>

export const priorityLabels = labels(priorityTerms)
export const powerLabels = labels(powerTerms)
export const roleLabels = labels(roleTerms)

/** "Theme first favours …; Balanced mixes …" for a setting's help popover. */
export const optionHelp = (entries: Record<string, GlossaryEntry>) =>
  Object.values(entries)
    .map(({ term, definition }) => `${term}: ${definition}`)
    .join(' ')
