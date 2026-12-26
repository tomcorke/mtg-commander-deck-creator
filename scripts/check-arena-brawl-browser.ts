import assert from 'node:assert/strict'
import { button, openScenario, withBrowser } from './fixtures/browser-harness.ts'
import { commander, fixtureCard, themeFirstState } from './fixtures/b10-browser.ts'
import { setDisplayPreferences } from './browser-display.ts'

const legalities = { commander: 'not_legal', brawl: 'legal' }
const walker = fixtureCard('Arena Walker', {
  legalities,
  type_line: 'Legendary Planeswalker',
  color_identity: ['G'],
})
const records = [
  commander,
  walker,
  fixtureCard('Banned Legend', {
    type_line: 'Legendary Creature',
    legalities: { commander: 'legal', brawl: 'banned' },
  }),
  ...Array.from({ length: 16 }, (_, i) =>
    fixtureCard('Arena Spell ' + i, { legalities, oracle_text: 'Draw a card.' }),
  ),
]
await withBrowser('ARENA_BRAWL', 5298, async (browser, base) => {
  const { page, errors, provider } = await openScenario(
    browser,
    base,
    { ...themeFirstState(), theme: '' },
    records,
  )
  await page.goto(base + '#start')
  const options = button(page, 'Options')
  const format = page.getByLabel('Deck format')
  assert.equal(await format.count(), 0)
  await options.click()
  assert.equal(await format.inputValue(), 'commander')
  await button(page, 'Choose ' + commander.name).waitFor()
  await format.selectOption('brawl')
  await page.keyboard.press('Escape')
  const choose = button(page, 'Choose ' + walker.name)
  await choose.waitFor()
  assert.equal(await button(page, 'Choose Banned Legend').count(), 0)
  assert.ok(provider.queries.some((q) => q.includes('legal:brawl') && q.includes('is:brawler')))
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 })
    for (const darkMode of [false, true]) {
      await setDisplayPreferences(page, { 'Dark mode': darkMode })
      await options.scrollIntoViewIfNeeded()
      const title = page.locator('#start-title')
      const before = await title.boundingBox()
      await options.click()
      assert.equal(await format.inputValue(), 'brawl')
      assert.deepEqual(await title.boundingBox(), before)
      const panel = await page.getByRole('group', { name: 'Options', exact: true }).boundingBox()
      assert.ok(panel && panel.x >= 0 && panel.x + panel.width <= width)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      if (process.env.BRAWL_SCREENSHOTS)
        await page.screenshot({
          path: process.env.BRAWL_SCREENSHOTS + '/' + width + '-' + darkMode + '.png',
        })
      await page.keyboard.press('Escape')
    }
  }
  await choose.click()
  await page.getByRole('button', { name: /^Keep current settings/ }).click()
  await page.locator('.card-offer').first().waitFor()
  assert.match(await page.locator('.card-offer').first().innerText(), /Arena Spell/)
  await page.reload()
  await page.getByText('Arena Brawl', { exact: true }).first().waitFor()
  await page.locator('.card-offer').first().waitFor()
  assert.match(await page.locator('.card-offer').first().innerText(), /Arena Spell/)
  assert.deepEqual(errors, [])
  console.log('Arena Brawl discovery and first batch passed')
})
