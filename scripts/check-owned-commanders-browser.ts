// "Only commanders I own": off by default and separate from ownership mode, it limits Start's
// suggestions, search, Random commander and partners, and Change commander, to owned cards.
// OWNED_COMMANDERS_SCREENSHOTS=<dir> also saves review evidence in light, dark and narrow layouts.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { Browser, Locator, Page } from 'playwright-core'
import { buildLocalCardIndex } from './build-card-index.ts'
import { serializeLocalCardIndex } from '../src/domain/local-card-index.ts'
import { button, heading, openScenario, withBrowser } from './fixtures/browser-harness.ts'
import { baseCandidates, commander, deckRecords, themeFirstState } from './fixtures/b10-browser.ts'
import {
  background,
  backgroundChooser,
  friendsForever,
  mockPartnerSearches,
  pairRecords,
  partnerLeader,
  partnerMage,
} from './fixtures/partner-pairs.ts'
import { setDisplayPreferences } from './browser-display.ts'

const output = process.env.OWNED_COMMANDERS_SCREENSHOTS
const layouts = output
  ? ([
      ['light', false, 1440],
      ['dark', true, 1440],
      ['narrow-light', false, 390],
      ['narrow', true, 390],
    ] as const)
  : ([['light', false, 1440]] as const)
const indexBody = serializeLocalCardIndex(
  buildLocalCardIndex({
    bulkUpdatedAt: '2026-10-24T10:00:00Z',
    sets: [{ code: 'tst', name: 'B10 Fixture Alpha', released_at: '2020-01-01', card_count: 1 }],
    creatureTypes: ['Elf'],
    cards: [
      ...new Map([...deckRecords, ...baseCandidates, ...pairRecords].map((c) => [c.name, c])),
    ].map(([, card]) => card),
  }),
)
const shoot = async (page: Page, name: string) => {
  assert(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    `${name} has no horizontal overflow`,
  )
  if (output) await page.screenshot({ path: join(output, `${name}.png`) })
}
const dialog = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true })
const option = (scope: Page | Locator) =>
  scope.getByRole('checkbox', { name: 'Only commanders I own', exact: true })
const stored = (page: Page, key: string) =>
  page.evaluate((key) => JSON.parse(localStorage.getItem(`option:${key}`) ?? 'null'), key)
/** Waits for exactly these commander tiles, in any order. */
const tiles = (scope: Page | Locator, names: string[]) =>
  assertEventually(async () =>
    assert.deepEqual(
      (await scope.locator('.commander-tile .card-reference-name').allInnerTexts()).toSorted(),
      names.toSorted(),
    ),
  )
async function assertEventually(check: () => Promise<void>) {
  for (let attempt = 0; ; attempt += 1)
    try {
      return await check()
    } catch (error) {
      if (attempt === 50) throw error
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
}
const includeUnowned = 'Include commanders I don’t own'
const owned = [partnerLeader, partnerMage, backgroundChooser]

async function importOwned(page: Page, label: string) {
  await heading(page, 'What do you want to play?').waitFor()
  assert(await option(page).isDisabled(), 'nothing to limit to without owned cards')
  await option(page).scrollIntoViewIfNeeded()
  await shoot(page, `${label}-start-no-list`)
  await button(page, 'Add owned cards').click()
  const list = dialog(page, 'Owned cards')
  await list
    .getByRole('textbox', { name: 'Owned card list' })
    .fill([...owned.map(({ name }) => name), 'B10 Ramp two'].join('\n'))
  await button(list, 'Save owned cards').click()
  await button(list, 'Done').click()
  await list.waitFor({ state: 'detached' })
  assert.equal(await option(page).isChecked(), false, 'importing never turns the limit on')
}

async function limitStart(page: Page, label: string, requests: string[]) {
  const clear = button(page, 'Clear filters').first()
  if ((await clear.isVisible()) && (await clear.isEnabled())) await clear.click()
  // Off, unowned commanders are offered as before.
  await button(page, `Choose ${friendsForever.name}`).waitFor()
  requests.length = 0
  await option(page).check()
  await tiles(
    page,
    owned.map(({ name }) => name),
  )
  assert.deepEqual(requests, [], 'the owned list is matched in the browser')
  assert.equal(await stored(page, 'onlyOwnedCommanders'), true)
  assert.equal(await stored(page, 'ownershipMode'), 'ignore', 'recommendations keep their mode')
  await page.getByText('3 commanders · Only commanders you own', { exact: true }).waitFor()
  await option(page).scrollIntoViewIfNeeded()
  await shoot(page, `${label}-start-limited`)

  const search = page.getByRole('textbox', { name: 'Search commanders', exact: true })
  if (!(await search.isVisible())) await button(page, 'Show filters').click()
  await search.fill('Friend')
  await heading(page, 'No commanders you own match these filters').waitFor()
  await heading(page, 'No commanders you own match these filters').scrollIntoViewIfNeeded()
  await shoot(page, `${label}-start-none`)
  await button(page, includeUnowned).click()
  assert.equal(await option(page).isChecked(), false)
  assert.equal(await stored(page, 'onlyOwnedCommanders'), false)
  await search.fill('')
  await option(page).check()
  await tiles(
    page,
    owned.map(({ name }) => name),
  )
}

async function limitPartners(page: Page, label: string) {
  const partners = dialog(page, 'Add a partner')
  await button(page, `Choose ${partnerLeader.name}`).click()
  await tiles(partners, [partnerMage.name])
  await shoot(page, `${label}-partner`)
  await page.keyboard.press('Escape')
  // This commander's only legal partner is unowned.
  await button(page, `Choose ${backgroundChooser.name}`).click()
  await partners.getByText(/^You own no legal partner/).waitFor()
  await shoot(page, `${label}-partner-none`)
  await button(partners, includeUnowned).click()
  await tiles(partners, [background.name])
  assert(await option(partners).evaluate((node) => node === document.activeElement))
  await option(partners).check()
  await partners.getByText(/^You own no legal partner/).waitFor()
  await page.keyboard.press('Escape')
  await partners.waitFor({ state: 'detached' })
}

async function limitRandom(page: Page, label: string, requests: string[]) {
  const random = dialog(page, 'Random commander')
  const drawn = random.locator('.card-reference-name')
  requests.length = 0
  await button(page, 'Random commander').click()
  let previous = ''
  for (let roll = 0; roll < 6; roll += 1) {
    await drawn.waitFor()
    const name = await drawn.innerText()
    assert(owned.some((card) => card.name === name) && name !== previous, name)
    previous = name
    if (!roll) await shoot(page, `${label}-random`)
    await button(random, 'Re-roll').click()
  }
  await drawn.waitFor()
  assert.deepEqual(requests, [], 'owned draws need no Scryfall request')
  await option(random).uncheck()
  await drawn.getByText(commander.name, { exact: true }).waitFor()
  assert(requests.some((url) => url.includes('/cards/random')))
  await option(random).check()
  await assertEventually(async () => {
    const [shown] = await drawn.allInnerTexts()
    assert(owned.some(({ name }) => name === shown))
  })
  await page.keyboard.press('Escape')
}

async function limitChange(page: Page, label: string) {
  await page.goto(`${page.url().split('#')[0]}#build`)
  await button(page, 'Change commander').first().click()
  const change = page.locator('section.change-commander-modal[role="dialog"]')
  assert(await option(change).isChecked(), 'one option covers both screens')
  // Only the green pair fits; the deck's own commander is unowned and stays listed.
  await tiles(change, [commander.name, partnerLeader.name, backgroundChooser.name])
  await shoot(page, `${label}-change`)
  const search = change.getByRole('textbox', { name: 'Search commanders', exact: true })
  await search.fill(commander.name)
  await change.getByText(/^No other commander you own matches/).waitFor()
  await tiles(change, [commander.name])
  await shoot(page, `${label}-change-none`)
  await button(change, includeUnowned).click()
  await search.fill(friendsForever.name)
  await button(change, `Choose ${friendsForever.name}`).click()
  await heading(page, 'Add a partner').waitFor()
  // Limiting again drops the unowned choice instead of leaving it ready to apply.
  await option(change).check()
  await heading(page, 'Change commander').waitFor()
  assert.equal(await change.locator('.change-commander-confirm').count(), 0)
  await search.fill('')
  await button(change, `Choose ${partnerLeader.name}`).click()
  await tiles(change, [partnerMage.name])
  await button(change, `Choose ${partnerMage.name} as partner`).click()
  await change.locator('.change-commander-confirm button.primary').click()
  await page
    .getByRole('button', { name: `${partnerLeader.name} & ${partnerMage.name}` })
    .first()
    .waitFor()
}

/** Choosing another commander replaces a deck still waiting on Scryfall, rather than doing nothing. */
async function chooseWhileLoading(page: Page) {
  const release = Promise.withResolvers<void>()
  await page.route('https://api.scryfall.com/cards/named?*', async (route) => {
    await release.promise
    await route.fallback()
  })
  await page.goto(new URL('#start', page.url()).href)
  await button(page, `Choose ${partnerLeader.name}`).click()
  await button(dialog(page, 'Add a partner'), 'Skip').click()
  await heading(page, partnerLeader.name).waitFor()
  await page.goBack()
  await option(page).uncheck()
  await button(page, `Choose ${commander.name}`).click()
  await heading(page, commander.name).waitFor()
  release.resolve()
  await heading(page, 'How do you want to play?').waitFor()
  await heading(page, commander.name).waitFor()
}

async function run(browser: Browser, base: string, [label, dark, width]: (typeof layouts)[number]) {
  const requests: string[] = []
  const { page, context, errors } = await openScenario(
    browser,
    base,
    themeFirstState(),
    [...baseCandidates, ...pairRecords, commander],
    (route) => route.fulfill({ contentType: 'application/json', body: indexBody }),
    async (page) => {
      await mockPartnerSearches(page, [])
      page.on('request', (request) => {
        if (/api\.scryfall\.com\/cards\//.test(request.url())) requests.push(request.url())
      })
    },
  )
  try {
    if (dark) await setDisplayPreferences(page, { 'Dark mode': true })
    await page.setViewportSize({ width, height: 1000 })
    await page.goto(`${base}#start`)
    await importOwned(page, label)
    await limitStart(page, label, requests)
    await limitPartners(page, label)
    await limitRandom(page, label, requests)
    await limitChange(page, label)
    await chooseWhileLoading(page)
    assert.deepEqual(errors, [], 'no page errors or unexpected native dialogs')
  } catch (error) {
    if (output) await page.screenshot({ path: join(output, `${label}-failure.png`) })
    throw error
  } finally {
    await context.close()
  }
}

await withBrowser('OWNED_COMMANDERS', 5313, async (browser, base) => {
  if (output) await mkdir(output, { recursive: true })
  await Promise.all(layouts.map((layout) => run(browser, base, layout)))
  console.log(
    'Owned commanders: import, suggestions, search, partners, Random commander and Change commander pass',
  )
})
