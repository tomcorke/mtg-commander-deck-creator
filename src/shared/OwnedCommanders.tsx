import type { ReactNode } from 'react'

import type { CommanderLimit } from '../app/useOwnedCardsState.ts'

/**
 * Limits commander choice to owned cards, on Start and in every commander dialog. `setup` says how
 * to add owned cards while there are none.
 */
export function OwnedCommandersOption({
  limit,
  setup,
  help,
  disabled = false,
  onChange = limit.setActive,
}: {
  limit: CommanderLimit
  setup?: ReactNode
  help?: string
  disabled?: boolean
  onChange?: (active: boolean) => void
}) {
  if (!limit.available && !setup) return null
  return (
    <div className="owned-commanders-option">
      <label>
        <input
          type="checkbox"
          checked={limit.active}
          disabled={disabled || !limit.available}
          onChange={(event) => onChange(event.target.checked)}
        />
        Only commanders I own
      </label>
      {!limit.available ? setup : limit.active && help && <p>{help}</p>}
    </div>
  )
}

/** The way out of an empty owned-only dialog; focus moves to the option it clears. */
export function IncludeUnownedButton({
  children = 'Include commanders I don’t own',
  onClick,
}: {
  children?: ReactNode
  onClick: () => void
}) {
  return (
    <button
      className="export"
      type="button"
      onClick={(event) => {
        event.currentTarget
          .closest('[role="dialog"]')
          ?.querySelector<HTMLInputElement>('.owned-commanders-option input')
          ?.focus()
        onClick()
      }}
    >
      {children}
    </button>
  )
}
