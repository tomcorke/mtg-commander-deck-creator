import assert from 'node:assert/strict'
import { test } from 'node:test'
import { deflateRawSync } from 'node:zlib'
import { parseOwnedCards } from './owned-cards.ts'
import {
  decodeOwnedCardsLink,
  OwnedCardsLinkError,
  ownedLinkLimits,
  ownedPayloadFromHash,
} from './owned-cards-link.ts'

// Built with Node's zlib, not the app's encoder, as another tool making links would.
const payloadFor = (text: string | Buffer) => `1.${deflateRawSync(text).toString('base64url')}`
const rejects = (payload: string, message: RegExp) =>
  assert.rejects(
    decodeOwnedCardsLink(payload),
    (error) => error instanceof OwnedCardsLinkError && message.test(error.message),
  )

test('a 2,500-name collection survives the link and the owned card parser', async () => {
  const names = Array.from({ length: 2500 }, (_, index) => {
    const id = `${(index * 7919).toString(36)} ${(index * 104729).toString(36)}`
    if (index % 50 === 0) return `Front ${id} // Back ${id}`
    if (index % 50 === 1) return `Commä, the ${id}`
    if (index % 50 === 2) return `"Quoted" ${id}`
    return `Synthetic ${id}`
  })
  const expected = names.map((name, index) => ({ name, quantity: (index % 4) + 1 }))
  const field = (name: string) => (/[",]/.test(name) ? `"${name.replaceAll('"', '""')}"` : name)
  const csv = `Quantity,Name\n${expected.map(({ name, quantity }) => `${quantity},${field(name)}\n`).join('')}`
  const payload = payloadFor(csv)
  assert(payload.length < ownedLinkLimits.encodedLength / 10, `room to grow: ${payload.length}`)

  const hash = new URL(`https://commander-creator.corke.dev/#owned=${payload}`).hash
  const source = await decodeOwnedCardsLink(ownedPayloadFromHash(hash)!)
  assert.equal(source, csv)
  const parsed = parseOwnedCards(source)
  assert.equal(parsed.format, 'csv')
  assert.deepEqual(parsed.skipped, [])
  const byName = (a: { name: string }, b: { name: string }) => (a.name < b.name ? -1 : 1)
  assert.deepEqual(parsed.cards.toSorted(byName), expected.toSorted(byName))
})

test('the limits accept a million characters and two million bytes, and no more', async () => {
  const full = 'x'.repeat(ownedLinkLimits.decodedBytes)
  assert.equal(await decodeOwnedCardsLink(payloadFor(full)), full)
  // A tiny payload that inflates past the limit stops while decompressing.
  await rejects(payloadFor(`${full}x`), /more cards than the app can read/)
  await rejects(
    `1.${'A'.repeat(ownedLinkLimits.encodedLength)}`,
    /more cards than the app can read/,
  )
  // At the limit the length check passes, so the content is what fails.
  await rejects(`1.${'A'.repeat(ownedLinkLimits.encodedLength - 2)}`, /damaged/)
})

test('damaged and unknown-version links are rejected', async () => {
  const valid = payloadFor('Quantity,Name\n1,Synthetic card\n')
  await rejects(valid.slice(0, -6), /damaged or incomplete/)
  await rejects('1.', /damaged or incomplete/)
  await rejects('1.not base64!', /damaged or incomplete/)
  await rejects(payloadFor(Buffer.from([0xff, 0xfe, 0xfd])), /damaged or incomplete/)
  await rejects(`2.${valid.slice(2)}`, /newer or unknown version/)
  await rejects('', /newer or unknown version/)
})

test('only #owned= fragments carry an owned-cards payload', () => {
  assert.equal(ownedPayloadFromHash('#owned=1.abc'), '1.abc')
  assert.equal(ownedPayloadFromHash('#share=1.abc'), null)
  assert.equal(ownedPayloadFromHash('#build/owned-cards'), null)
})
