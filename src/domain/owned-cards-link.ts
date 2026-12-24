import { decodeLinkText, type LinkTextProblem } from './link-text.ts'

/**
 * An owned-cards link hands a collection to this app in its `#owned=` fragment, as a CSV with
 * the header `Quantity,Name` for `parseOwnedCards`. Nothing is saved until the player confirms.
 */
export const ownedLinkPrefix = '#owned='
export const ownedLinkLimits = {
  /** A 2,400-name collection encodes to about 29,000 characters. */
  encodedLength: 1_000_000,
  decodedBytes: 2_000_000,
} as const

export class OwnedCardsLinkError extends Error {}
const problems: Record<LinkTextProblem, string> = {
  damaged: 'This owned cards link is damaged or incomplete.',
  tooLarge: 'This owned cards link holds more cards than the app can read.',
  unknownVersion: 'This owned cards link comes from a newer or unknown version of the app.',
}

/** The payload of an `#owned=` fragment, or null for any other fragment. */
export const ownedPayloadFromHash = (hash: string) =>
  hash.startsWith(ownedLinkPrefix) ? hash.slice(ownedLinkPrefix.length) : null

/** The list an untrusted owned-cards payload holds, or throws `OwnedCardsLinkError`. */
export const decodeOwnedCardsLink = (payload: string) =>
  decodeLinkText(payload, ownedLinkLimits, (problem) => new OwnedCardsLinkError(problems[problem]))
