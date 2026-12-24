// Owned-cards links: a link from a collection tool opens the Owned cards dialog with its list for
// review, in an open or fresh tab. Nothing is saved until the player confirms, saving can turn on
// Owned cards only, and unreadable links change nothing.
// OWNED_CARDS_LINK_SCREENSHOTS=<dir> also saves review evidence in light, dark and narrow layouts.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { Browser, Page } from 'playwright-core'
import { toDeckCard } from '../src/domain/card-model.ts'
import { encodeLinkText } from '../src/domain/link-text.ts'
import { button, openScenario, withBrowser } from './fixtures/browser-harness.ts'
import { deckRecords, makeState } from './fixtures/b10-browser.ts'
import { setDisplayPreferences } from './browser-display.ts'

const output = process.env.OWNED_CARDS_LINK_SCREENSHOTS
const layouts = output
  ? ([
      ['light', false, 1440],
      ['dark', true, 1440],
      ['narrow', true, 390],
    ] as const)
  : ([['light', false, 1440]] as const)
const shoot = async (page: Page, name: string) => {
  if (output) await page.screenshot({ path: join(output, `${name}.png`) })
}
const dialog = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true })
const owned = (page: Page) => dialog(page, 'Owned cards')
const hash = (page: Page) => new URL(page.url()).hash
const title = (page: Page) => page.title()
const offers = (page: Page) =>
  page.locator('.card-offer .card-copy .card-reference-name').allInnerTexts()
const mode = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('option:ownershipMode') ?? 'null'))
const savedList = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<{ name: string; quantity: number }[] | null>((resolve, reject) => {
        const open = indexedDB.open('commander-deck-creator')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const get = open.result
            .transaction('storage')
            .objectStore('storage')
            .get('commander-owned-cards')
          get.onsuccess = () => {
            open.result.close()
            resolve(get.result ? JSON.parse(get.result).cards : null)
          }
        }
      }),
  )
const linkFor = async (base: string, rows: string[]) =>
  `${base}#owned=${await encodeLinkText(`Quantity,Name\n${rows.join('\n')}\n`)}`

async function firstLink(page: Page, base: string, label: string) {
  const link = await linkFor(base, ['1,B10 Ramp two', '2,B10 Spare 3', '0,B10 Spare 4'])
  const before = { title: await title(page), offers: await offers(page) }
  await page.goto(link)
  await owned(page).getByText('Found 2 cards (3 copies) in this CSV.').waitFor()
  await owned(page).getByText('Skipped 1 line: line 4 (No owned copies).').waitFor()
  assert.equal(hash(page), '#build', 'the app route replaces the owned fragment')
  await page.waitForTimeout(500)
  await shoot(page, `${label}-review`)
  // Closing keeps everything as it was.
  await button(owned(page), 'Close without saving').click()
  await owned(page).waitFor({ state: 'detached' })
  assert.equal(await savedList(page), null)
  assert.equal(await mode(page), 'ignore')
  assert.deepEqual({ title: await title(page), offers: await offers(page) }, before)

  // The same link opens again, and saving it builds only from these cards by default.
  await page.goto(link)
  assert(
    await owned(page).getByRole('checkbox', { name: 'Recommend only cards I own' }).isChecked(),
  )
  await button(owned(page), 'Save owned cards').click()
  await owned(page)
    .getByText('Saved 2 cards (3 copies). Recommendations will offer only cards you own.')
    .waitFor()
  await shoot(page, `${label}-saved`)
  await button(owned(page), 'Done').click()
  assert.equal(await mode(page), 'only')
  await page.waitForFunction(() => {
    const badges = document.querySelectorAll('.card-offer .owned-badge').length
    return badges === 2 && document.querySelectorAll('.card-offer').length === 2
  })
  assert.deepEqual((await offers(page)).toSorted(), ['B10 Ramp two', 'B10 Spare 3'])
  assert.equal(await title(page), before.title, 'the deck is unchanged')
}

async function replaceInFreshTab(page: Page, base: string, label: string) {
  const link = await linkFor(base, ['5,B10 Spare 3'])
  await Promise.all([
    page.waitForEvent('load'),
    page.evaluate((url) => {
      history.replaceState(null, '', url)
      location.reload()
    }, link),
  ])
  await owned(page).getByText('Found 1 card (5 copies) in this CSV.').waitFor()
  assert.equal(hash(page), '#build')
  await owned(page).getByText('You already have 2 cards (3 copies) saved').waitFor()
  await shoot(page, `${label}-replace`)
  await button(owned(page), 'Replace owned cards').click()
  const confirm = dialog(page, 'Replace owned cards?')
  await confirm.waitFor()
  await shoot(page, `${label}-confirm`)
  await button(confirm.locator('.export-actions'), 'Cancel').click()
  assert.equal((await savedList(page))?.length, 2, 'cancelling keeps the saved list')
  // The confirmation sits above the review, so its button is clickable.
  await button(owned(page), 'Replace owned cards').click()
  await button(confirm, 'Replace owned cards').click()
  await owned(page).getByText('Saved 1 card (5 copies).').waitFor()
  assert.deepEqual(await savedList(page), [{ name: 'B10 Spare 3', quantity: 5 }])
  assert.equal(await mode(page), 'only')
  await button(owned(page), 'Done').click()

  // Adding sums copies, and clearing the box turns Owned cards only off.
  await page.goto(await linkFor(base, ['1,B10 Spare 3', '1,B10 Ramp two']))
  await owned(page).getByRole('checkbox', { name: 'Recommend only cards I own' }).uncheck()
  await button(owned(page), 'Add to owned cards').click()
  await owned(page).getByText('Saved 2 cards (2 copies) to your owned cards.').waitFor()
  assert.deepEqual(await savedList(page), [
    { name: 'B10 Ramp two', quantity: 1 },
    { name: 'B10 Spare 3', quantity: 6 },
  ])
  assert.equal(await mode(page), 'ignore')
  await page.keyboard.press('Escape')
  await owned(page).waitFor({ state: 'detached' })
}

/** A link opened over other work, and links that cannot be read, change nothing. */
async function overOpenWork(page: Page, base: string, label: string) {
  await button(page, 'Import deck').click()
  const importDialog = dialog(page, 'Import deck')
  await importDialog.getByRole('textbox', { name: 'Exported deck list' }).fill('1 Half-typed')
  const list = await savedList(page)
  const valid = await linkFor(base, ['1,B10 Ramp two'])
  for (const [link, message] of [
    [`${base}#owned=1.not-a-list`, 'This owned cards link is damaged or incomplete.'],
    [
      valid.replace('#owned=1.', '#owned=2.'),
      'This owned cards link comes from a newer or unknown version of the app.',
    ],
    [
      `${base}#owned=1.${'A'.repeat(1_000_000)}`,
      'This owned cards link holds more cards than the app can read.',
    ],
  ]) {
    await page.goto(link)
    await owned(page).getByRole('alert').getByText(message).waitFor()
    assert.equal(hash(page), '#build/import')
    if (message.includes('damaged')) await shoot(page, `${label}-damaged`)
    await button(owned(page), 'Close').click()
    await owned(page).waitFor({ state: 'detached' })
  }
  await page.goto(valid)
  await button(owned(page), 'Close without saving').click()
  assert.equal(
    await importDialog.getByRole('textbox', { name: 'Exported deck list' }).inputValue(),
    '1 Half-typed',
  )
  assert.deepEqual(await savedList(page), list)
  await page.keyboard.press('Escape')
}

async function largeListOnStart(page: Page, base: string, label: string) {
  await page.goto(`${base}#start`)
  const rows = Array.from(
    { length: 2500 },
    (_, index) => `1,Synthetic ${(index * 7919).toString(36)}`,
  )
  await page.goto(await linkFor(base, rows))
  await owned(page).getByText('Found 2,500 cards (2,500 copies) in this CSV.').waitFor()
  assert.equal(hash(page), '#start')
  await shoot(page, `${label}-start`)
  await page.keyboard.press('Escape')
}

async function run(browser: Browser, base: string, [label, dark, width]: (typeof layouts)[number]) {
  const { page, context, errors } = await openScenario(
    browser,
    base,
    makeState({ deck: deckRecords.slice(0, 10).map(toDeckCard) }),
  )
  try {
    await page.setViewportSize({ width, height: 1000 })
    if (dark) await setDisplayPreferences(page, { 'Dark mode': true })
    await firstLink(page, base, label)
    await replaceInFreshTab(page, base, label)
    await overOpenWork(page, base, label)
    await largeListOnStart(page, base, label)
    assert.deepEqual(errors, [], 'no page errors or unexpected native dialogs')
  } finally {
    await context.close()
  }
}

await withBrowser('OWNED_CARDS_LINK', 5312, async (browser, base) => {
  if (output) await mkdir(output, { recursive: true })
  await Promise.all(layouts.map((layout) => run(browser, base, layout)))
  console.log(
    'Owned-cards links: review, close, save as Owned only, replace, unreadable links and a 2,500-name list pass',
  )
})
