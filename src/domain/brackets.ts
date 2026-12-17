import type { ComboLink } from './combo-index.ts'
import type { Bracket, PowerFilters, PowerTarget } from './recommendation-types.ts'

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
} satisfies Record<Bracket, unknown>
export const targets = Object.keys(brackets) as Bracket[]
export const basePower = (target: PowerTarget) =>
  typeof target === 'string' ? target : target.base
export const powerChoice = (target: PowerTarget) =>
  typeof target === 'object' && target.custom ? 'custom' : basePower(target)
export const openPower = (target?: PowerTarget) =>
  !!target && ['high', 'unlimited'].includes(basePower(target))

export function powerFilters(target: PowerTarget): PowerFilters {
  if (typeof target === 'object') return target.filters
  const { total, fast } = brackets[target]
  return {
    total: Number.isFinite(total) ? total : null,
    fast: Number.isFinite(fast) ? fast : null,
    denial: target !== 'unlimited',
    turns: !openPower(target),
    pairs: !openPower(target),
  }
}
export function filterSettings(powerTarget: PowerTarget) {
  const { total } = powerFilters(powerTarget)
  return { powerTarget, excludeGameChangers: total === 0, limitGameChangers: total === 3 }
}
export function editFilters(target: PowerTarget, filters: PowerFilters, custom = false) {
  const base = basePower(target)
  const required = powerFilters(base)
  const relaxed =
    (filters.total ?? Infinity) > (required.total ?? Infinity) ||
    (filters.fast ?? Infinity) > (required.fast ?? Infinity) ||
    (required.denial && !filters.denial) ||
    (required.turns && !filters.turns) ||
    (required.pairs && !filters.pairs)
  return filterSettings({
    base,
    filters,
    custom: custom || powerChoice(target) === 'custom' || relaxed,
  })
}
export function isPowerTarget(value: unknown): value is PowerTarget {
  if (typeof value === 'string') return targets.includes(value as Bracket)
  if (!value || typeof value !== 'object') return false
  const { base, custom, filters } = value as Exclude<PowerTarget, string>
  return (
    targets.includes(base) &&
    typeof custom === 'boolean' &&
    !!filters &&
    [0, 3, 6, null].includes(filters.total) &&
    [0, 3, null].includes(filters.fast) &&
    [filters.denial, filters.turns, filters.pairs].every((v) => typeof v === 'boolean') &&
    (custom || powerChoice(editFilters(base, filters).powerTarget) !== 'custom')
  )
}
export const powerName = (target: PowerTarget) =>
  powerChoice(target) === 'custom' ? 'Custom' : brackets[basePower(target)].name

export function guidance(target: PowerTarget) {
  if (powerChoice(target) === 'custom')
    return 'Custom recommendation filters are active. No bracket selected.'
  const { turns, total, fast } = brackets[basePower(target)]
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
  const { fast, total, denial, turns } = powerFilters(target)
  const name = powerName(target)
  if (permanentFastMana(card) && fast !== null && deck.filter(permanentFastMana).length >= fast)
    return name + ' allows ' + fast + ' Permanent Fast Mana cards.'
  if (gameChanger(card) && total !== null && deck.filter(gameChanger).length >= total)
    return name + ' allows ' + total + ' Game Changers.'
  if (denial && massDenial(card))
    return 'Possible mass land denial falls outside ' + name + ' guidance.'
  if (turns && (multipleTurns(card) || (extraTurn(card) && deck.some(extraTurn))))
    return 'Check extra turns. ' + name + ' expects at most one intentional extra turn.'
  return ''
}

export function completesPair(
  card: SignalCard,
  deck: SignalCard[],
  target: PowerTarget | undefined,
  links: ComboLink[] = [],
) {
  return (
    target !== undefined &&
    powerFilters(target).pairs &&
    links.some(
      (link) =>
        link.cards.length === 2 &&
        (link.wins || link.loopOrLock) &&
        link.cards.includes(card.name) &&
        link.cards.every((name) => name === card.name || deck.some((piece) => piece.name === name)),
    )
  )
}
