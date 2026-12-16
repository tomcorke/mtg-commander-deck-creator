import type { ComboLink } from './combo-index.ts'
import type { PowerTarget } from './recommendation-types.ts'

// Persisted IDs precon and upgraded remain compatible with existing decks.
// https://magic.wizards.com/en/news/announcements/commander-brackets-beta-update-december-14-2026
export const brackets = {
  exhibition: {
    name: 'Exhibition',
    turns: 9,
    total: 0,
    fast: 0,
    intent: 'Build around a story or theme, even at the expense of strength.',
  },
  precon: {
    name: 'Battlecruiser',
    turns: 8,
    total: 0,
    fast: 0,
    intent: 'Build a board at a relaxed pace and let opponents see the win coming.',
  },
  upgraded: {
    name: 'Clash',
    turns: 7,
    total: 3,
    fast: 0,
    intent: 'Disrupt opponents and turn a strong board into a win in a turn or two.',
  },
  high: {
    name: 'High-Power',
    turns: 5,
    total: 6,
    fast: 3,
    intent: 'Protect powerful threats and win with little warning or setup.',
  },
  unlimited: {
    name: 'Unlimited',
    turns: null,
    total: Infinity,
    fast: Infinity,
    intent: 'Prioritise winning from any position. This includes cEDH.',
  },
} satisfies Record<PowerTarget, unknown>
export const targets = Object.keys(brackets) as PowerTarget[]
export const openPower = (target?: PowerTarget) => target === 'high' || target === 'unlimited'
export function guidance(target: PowerTarget) {
  const { turns, total, fast } = brackets[target]
  if (!turns) return 'Games can end on any turn. No additional bracket restrictions.'
  const games = total
    ? 'Up to ' +
      total +
      ' Game Changers' +
      (fast ? ', including up to 3 Permanent Fast Mana cards' : ', excluding Permanent Fast Mana')
    : 'No Game Changers'
  return (
    'About ' +
    turns +
    ' setup turns. ' +
    games +
    '. No mass land denial.' +
    (openPower(target)
      ? ''
      : ' At most one intentional extra turn. Avoid planned two-card loops, locks and wins.')
  )
}

type SignalCard = { name: string; detail?: string; gameChanger?: boolean }
// Scryfall provides a boolean, not the category. Cover stale saved flags across the December update.
const fastMana = new Set([
  'Ancient Tomb',
  'Chrome Mox',
  "Gaea's Cradle",
  'Gemstone Caverns',
  'Grim Monolith',
  "Lion's Eye Diamond",
  'Mana Vault',
  "Mishra's Workshop",
  'Mox Amber',
  'Mox Diamond',
  'Mox Opal',
  "Serra's Sanctum",
])
const added = new Set([
  'Entomb',
  'Demonic Consultation',
  'Tainted Pact',
  'Displacer Kitten',
  'Mana Drain',
  'Griselbrand',
  'Sylvan Primordial',
])
const removed = new Set(['Biorhythm', 'Coalition Victory', 'Consecrated Sphinx', 'Panoptic Mirror'])
export const permanentFastMana = (card: SignalCard) => fastMana.has(card.name)
export function gameChanger(card: SignalCard) {
  if (permanentFastMana(card) || added.has(card.name)) return true
  return removed.has(card.name) ? false : card.gameChanger
}
export const grantsExtraTurn = (text: string) =>
  text
    .split(/[.\n]/)
    .some(
      (effect) =>
        !/can't|cannot|can’t|skip|instead/i.test(effect) &&
        /\b(?:takes?|gets?) (?:an?|one|two|three|\d+|x) extra turns?\b/i.test(effect),
    )
const denialExamples = new Set(['Armageddon', 'Ruination', 'Sunder', 'Winter Orb', 'Blood Moon'])
export const massDenial = (card: SignalCard) =>
  denialExamples.has(card.name) ||
  (card.detail ?? '')
    .split(/[.\n]/)
    .some(
      (effect) =>
        !/\bexcept (?:for )?[^.]*\blands\b|\btarget lands don't untap\b/i.test(effect) &&
        /\b(?:destroy|exile|return) all [^.]*\blands\b|\beach player sacrifices (?:all|four|five|six|\d{2,}|[4-9]) lands\b|\blands don't untap\b|\bnonbasic lands are (?:Mountains|Islands|Swamps|Forests|Plains)\b(?! in addition)/i.test(
          effect,
        ),
    )
export const extraTurn = (card: SignalCard) => grantsExtraTurn(card.detail ?? '')
export const multipleTurns = (card: SignalCard) =>
  extraTurn(card) &&
  /\b(?:takes?|gets?) (?:two|three|[2-9]|\d{2,}) extra turns\b/i.test(card.detail ?? '')
export function targetError(card: SignalCard, deck: SignalCard[], target?: PowerTarget) {
  if (!target || target === 'unlimited') return ''
  const { fast, total, name } = brackets[target]
  if (permanentFastMana(card) && deck.filter(permanentFastMana).length >= fast)
    return name + ' allows ' + fast + ' Permanent Fast Mana cards.'
  if (gameChanger(card) && deck.filter(gameChanger).length >= total)
    return name + ' allows ' + total + ' Game Changers.'
  if (massDenial(card)) return 'Possible mass land denial falls outside ' + name + ' guidance.'
  if (!openPower(target) && (multipleTurns(card) || (extraTurn(card) && deck.some(extraTurn))))
    return 'Check extra turns. ' + name + ' expects at most one intentional extra turn.'
  return ''
}

/** Avoid automatically choosing a known pair. Individual offers still let players judge intent. */
export function completesPair(
  card: SignalCard,
  deck: SignalCard[],
  target: PowerTarget | undefined,
  links: ComboLink[] = [],
) {
  return (
    target !== undefined &&
    !openPower(target) &&
    links.some(
      (link) =>
        link.cards.length === 2 &&
        (link.wins || link.loopOrLock) &&
        link.cards.includes(card.name) &&
        link.cards.every((name) => name === card.name || deck.some((piece) => piece.name === name)),
    )
  )
}
