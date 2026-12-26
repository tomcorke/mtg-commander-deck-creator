import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { useVisualPreferences } from './VisualPreferencesContext.tsx'

export function DisplaySettingsMenu({ children }: { children?: ReactNode }) {
  const label = children ? 'Options' : 'Display'
  const preferences = useVisualPreferences()
  const [open, setOpen] = useState(false)
  const wrapper = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const id = useId()
  const close = () => {
    setOpen(false)
    trigger.current?.focus()
  }
  useEffect(() => {
    if (!open) return
    wrapper.current?.querySelector<HTMLElement>('input, select')?.focus()
    const outside = (event: PointerEvent) => {
      if (!wrapper.current?.contains(event.target as Node)) close()
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])
  const controls = [
    ['Dark mode', preferences.darkMode, preferences.setDarkMode],
    ['Commander art and colours', preferences.commanderStyling, preferences.setCommanderStyling],
    ['Card reveal animation', preferences.cardReveals, preferences.setCardReveals],
    ['Motion and finishes', preferences.cardEffects, preferences.setCardEffects],
  ] as const
  return (
    <div
      className="display-settings"
      ref={wrapper}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          event.preventDefault()
          event.stopPropagation()
          close()
        }
      }}
    >
      <button
        ref={trigger}
        className={children ? 'export start-options' : 'export'}
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        {label}
      </button>
      {open && (
        <div
          id={id}
          className="display-settings-panel"
          role="group"
          aria-label={children ? 'Options' : 'Display settings'}
        >
          {children}
          {controls.map(([label, checked, setValue]) => (
            <label key={label}>
              <input
                type="checkbox"
                checked={checked}
                disabled={label === 'Card reveal animation' && !preferences.cardEffects}
                onChange={(event) => setValue(event.target.checked)}
              />{' '}
              {label}
            </label>
          ))}
          <label>
            Zoomed card size{' '}
            <select
              value={preferences.previewScale}
              onChange={(event) => preferences.setPreviewScale(Number(event.target.value))}
            >
              <option value={1}>Standard</option>
              <option value={1.4}>Large</option>
              <option value={1.8}>Extra large</option>
            </select>
          </label>
        </div>
      )}
    </div>
  )
}
