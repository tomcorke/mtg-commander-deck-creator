import { brackets, targets, guidance, gameChanger } from './brackets.ts'
import type { PowerTarget, RecommendationStyle } from '../recommendations.ts'

export type PlayStyle = 'casual' | Exclude<PowerTarget, 'precon' | object>
export type PlayStyleSettings = {
  powerTarget: PowerTarget
  recommendationStyle: RecommendationStyle
  excludeGameChangers: boolean
  limitGameChangers: boolean
  excludeTutors: boolean
  excludeExtraTurns: boolean
}
export const playStyles = targets.map((target, index) => ({
  id: (target === 'precon' ? 'casual' : target) as PlayStyle,
  label: index + 1 + ' · ' + brackets[target].name,
  summary: brackets[target].intent,
  description: guidance(target),
}))
export function playStyleSettings(current: PlayStyleSettings, style: PlayStyle): PlayStyleSettings {
  const powerTarget = style === 'casual' ? 'precon' : style
  const relaxed = brackets[powerTarget].total === 0
  return {
    ...current,
    powerTarget,
    recommendationStyle: relaxed ? 'thematic' : style === 'upgraded' ? 'balanced' : 'competitive',
    excludeGameChangers: relaxed,
    limitGameChangers: style === 'upgraded',
    excludeTutors: relaxed,
    excludeExtraTurns: false,
  }
}
export const gameChangerLimit = 3
export const gameChangersAtLimit = (deck: { name?: string; gameChanger?: boolean }[]) =>
  deck.filter((card) => gameChanger({ name: card.name ?? '', gameChanger: card.gameChanger }))
    .length >= gameChangerLimit

export function matchingPlayStyle(current: PlayStyleSettings) {
  return playStyles.find(({ id }) => {
    const preset = playStyleSettings(current, id)
    return Object.keys(preset).every(
      (key) => preset[key as keyof PlayStyleSettings] === current[key as keyof PlayStyleSettings],
    )
  })?.id
}
