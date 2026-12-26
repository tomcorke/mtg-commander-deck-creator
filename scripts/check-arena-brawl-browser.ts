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
  const format = page.getByLabel('Deck format')
  assert.equal(await format.inputValue(), 'commander')
  await button(page, 'Choose ' + commander.name).waitFor()
  await format.selectOption('brawl')
  const choose = button(page, 'Choose ' + walker.name)
  await choose.waitFor()
  assert.equal(await button(page, 'Choose Banned Legend').count(), 0)
  assert.ok(provider.queries.some((q) => q.includes('legal:brawl') && q.includes('t:planeswalker')))
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 })
    for (const darkMode of [false, true]) {
      await setDisplayPreferences(page, { 'Dark mode': darkMode })
      await format.scrollIntoViewIfNeeded()
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      if (process.env.BRAWL_SCREENSHOTS)
        await page.screenshot({
          path: process.env.BRAWL_SCREENSHOTS + '/' + width + '-' + darkMode + '.png',
        })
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
