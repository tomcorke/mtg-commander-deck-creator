import type { TestContext } from 'node:test'
import type { TimerOptions } from 'node:timers'
import timers from 'node:timers/promises'

/** Advance both provider clocks by each requested wait in serial, synthetic fetch tests. */
export function mockProviderClock(t: TestContext) {
  const start = Date.now()
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: start })
  t.mock.method(performance, 'now', () => Date.now() - start)

  const schedule = globalThis.setTimeout
  t.mock.method(globalThis, 'setTimeout', (callback: () => void, ms = 0) => {
    const timer = schedule(callback, ms)
    queueMicrotask(() => t.mock.timers.tick(ms))
    return timer
  })
  const sleep = timers.setTimeout
  t.mock.method(timers, 'setTimeout', (ms = 0, value?: unknown, options?: TimerOptions) => {
    const pending = sleep(ms, value, options)
    t.mock.timers.tick(ms)
    return pending
  })
}
