import { useEffect, useState } from 'react'
import { appStorage } from '../app-storage.ts'
import { readOwnedCardList } from '../domain/owned-cards.ts'
import {
  decodeOwnedCardsLink,
  OwnedCardsLinkError,
  ownedPayloadFromHash,
} from '../domain/owned-cards-link.ts'

/** An owned-cards link opened in this browser: a list to review, or why it cannot be read. */
export type OwnedCardsLink = { id: number } & ({ source: string } | { error: string })

// Read before the first route write replaces the link's fragment with the app route.
const initialPayload =
  typeof window === 'undefined' ? null : ownedPayloadFromHash(window.location.hash)

/** The full owned list for viewing; the builder keeps only per-name quantities. */
export function useOwnedCardsState() {
  const [ownedCardList, setOwnedCardList] = useState(() => readOwnedCardList(appStorage))
  const [ownedCardsLink, setOwnedCardsLink] = useState<OwnedCardsLink | null>(null)
  // The id tells apart two openings of the same link.
  const [opened, setOpened] = useState({ id: 0, payload: initialPayload })
  useEffect(() => {
    const { id, payload } = opened
    if (payload === null) return
    let current = true
    decodeOwnedCardsLink(payload).then(
      (source) => current && setOwnedCardsLink({ id, source }),
      (error: unknown) =>
        current &&
        setOwnedCardsLink({
          id,
          error:
            error instanceof OwnedCardsLinkError
              ? error.message
              : 'This owned cards link could not be read.',
        }),
    )
    return () => {
      current = false
    }
  }, [opened])
  return {
    ownedCardList,
    setOwnedCardList,
    ownedCardsLink,
    openOwnedCardsLink: (payload: string) => setOpened(({ id }) => ({ id: id + 1, payload })),
    closeOwnedCardsLink: () => setOwnedCardsLink(null),
  }
}
