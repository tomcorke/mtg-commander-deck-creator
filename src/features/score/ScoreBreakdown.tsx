import {
  recommendationScoreFactorMaximums,
  type RecommendationScoreBreakdown,
} from '../../domain/recommendation-types'

const recommendationScoreFactors = [
  {
    key: 'evidence',
    label: 'Evidence',
    max: recommendationScoreFactorMaximums.evidence,
    description: 'Strength of the commander and source evidence supporting this card.',
  },
  {
    key: 'theme',
    label: 'Theme',
    max: recommendationScoreFactorMaximums.theme,
    description: 'Whether the card directly matches your theme.',
  },
  {
    key: 'subThemes',
    label: 'Extra themes',
    max: recommendationScoreFactorMaximums.subThemes,
    description: 'Support for the extra themes you added.',
  },
  {
    key: 'collection',
    label: 'Sets and owned cards',
    max: recommendationScoreFactorMaximums.collection,
    description:
      'Matches the sets you build from or the cards you own. Only modes filter; Prefer modes boost matches.',
  },
  {
    key: 'deckFit',
    label: 'Deck fit',
    max: recommendationScoreFactorMaximums.deckFit,
    description: 'How closely this card matches patterns and tags from cards already in your deck.',
  },
  {
    key: 'preferences',
    label: 'Preferences',
    max: recommendationScoreFactorMaximums.preferences,
    description: 'Learned affinity from cards you liked, ignored, or selected from a collection.',
  },
  {
    key: 'deckNeeds',
    label: 'Deck needs',
    max: recommendationScoreFactorMaximums.deckNeeds,
    description:
      'Urgency of roles your deck is missing, such as ramp, draw, lands, or removal. Off-theme ramp, draw and interaction that few of this commander’s EDHREC decks play earn less, so staples lead.',
  },
  {
    key: 'package',
    label: 'Strategy package',
    max: recommendationScoreFactorMaximums.package,
    description:
      'Fills the side of a sacrifice, tokens or creature-type plan your deck lacks: an enabler when payoffs outnumber enablers, a payoff when enablers outnumber payoffs, or the first protection. A creature-type deck wants about one payoff, such as a banner, per three creatures of the type. A heuristic, not a measure of card quality.',
  },
  {
    key: 'combo',
    label: 'Combo completion',
    max: recommendationScoreFactorMaximums.combo,
    description:
      'High-Power and Unlimited only: completes a Commander Spellbook combo with cards already in your deck. A combo whose listed results end the game, such as a win or unbounded damage, counts more than one that does not. Spellbook is a community database; a listed combo is not a bracket rating.',
  },
  {
    key: 'manaFitPenalty',
    label: 'Mana-fit penalty',
    max: recommendationScoreFactorMaximums.manaFitPenalty,
    description:
      'Deducts up to 10 points when a spell’s mana value or coloured pips exceed the deck’s current land, ramp, or colour support. This is a heuristic, not a casting probability.',
  },
  {
    key: 'powerFitPenalty',
    label: 'Power-target penalty',
    max: recommendationScoreFactorMaximums.powerFitPenalty,
    description:
      'Clash gently favours lower-cost ramp, draw and interaction; High-Power and Unlimited favour them more strongly. Exhibition and Battlecruiser add no deduction. Mana value is a pace heuristic, not a bracket verdict or a win-turn prediction.',
  },
  {
    key: 'popularityPenalty',
    label: 'Popularity penalty',
    max: recommendationScoreFactorMaximums.popularityPenalty,
    description:
      'Thematic goal deduction for heavily played staples so more distinctive picks can surface.',
  },
] as const

type RecommendationScoreFactor = (typeof recommendationScoreFactors)[number]['key']
export function ScoreBreakdown({
  score,
  showPopularityPenalty,
  showCollection,
  showTheme,
  showSubThemes,
  showCombo = false,
}: {
  score: RecommendationScoreBreakdown
  showPopularityPenalty: boolean
  showCollection: boolean
  showTheme: boolean
  showSubThemes: boolean
  showCombo?: boolean
}) {
  const visibleFactors = recommendationScoreFactors.filter(
    ({ key }) =>
      (showPopularityPenalty || key !== 'popularityPenalty') &&
      (showCollection || key !== 'collection') &&
      (showTheme || key !== 'theme') &&
      (showSubThemes || key !== 'subThemes') &&
      (showCombo || key !== 'combo'),
  )
  const positiveTotal = 108 + (showCombo ? recommendationScoreFactorMaximums.combo : 0)
  return (
    <details className="score-breakdown">
      <summary className="score-breakdown-heading">Why this card</summary>
      <dl className="score-factors">
        {visibleFactors.map(({ key, label, max, description }) => (
          <div
            className="score-factor-row"
            tabIndex={0}
            aria-describedby={`score-factor-${key}`}
            key={key}
          >
            <dt>{label}</dt>
            <dd>
              {Math.round(score[key as RecommendationScoreFactor] * 10) / 10} / {max}
            </dd>
            <span
              className="action-help end score-factor-tooltip"
              id={`score-factor-${key}`}
              role="tooltip"
            >
              {description}
            </span>
          </div>
        ))}
      </dl>
      <p className="score-note">
        Positive factors total {positiveTotal} points. Mana-fit, power-target and popularity
        penalties reduce the total.
      </p>
    </details>
  )
}
