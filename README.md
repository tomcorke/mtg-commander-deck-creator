# Commander deck creator

Interactive browser app for building a 100-card MTG Commander deck. Pick a theme, colour identity, or commander, then review cards in small batches and export the result for Moxfield.

## Run locally

Requires Node.js 22.

```bash
pnpm install
pnpm dev
```

Vite prints the local URL and reloads the page after source changes. Live fetching works without generated data. Run `pnpm build:card-index` to enable the optional local card pool during development, and `pnpm build:combo-index` for Deck review's known combos ([combo data](docs/domain/combo-data.md)); `pnpm build` generates both automatically using daily bulk-data caches and a validated previous-index fallback. See [local card index](docs/domain/local-card-index.md) for coverage, freshness and measured sizes.

## Checks

```bash
pnpm test
pnpm lint
pnpm typecheck
pnpm build
```

## Troubleshooting

The header shows an API request sign only while EDHREC or Scryfall is cooling down or background enrichment is waiting. Add `?diagnostics` to the app URL, for example `https://commander-creator.corke.dev/?diagnostics`, to keep it visible; hover, focus or click it for this tab's active and queued requests.

## Recommendation audit

Run all three headless policies against four reference precons:

```bash
pnpm audit:recommendations -- --output recommendation-audit.md
```

The script fetches current Archidekt, EDHREC, and Scryfall data, then imports the same recommendation builder and queue transition functions used by the app. It does not automate or duplicate the UI implementation. Add `--local-index public/local-card-index.json` to include a pinned local corpus in production role-gap retrieval; live evidence remains live, not a full replay.

Issue #98 fixed-input build evidence records a failed initial output capture and a successful offline replay whose exact equality remains unproven: [read the evidence](docs/agents/deckbuild/fixed-input-build-evidence-v1.md).

## MTG knowledge

Shared rules, format policy, commander eligibility, and provider references live in the sibling `E:/working/mtg-knowledge-base` repository. Keep both checkouts side by side when working on MTG-dependent behavior. Start with [CONTEXT.md](CONTEXT.md); app terminology, heuristic limits, and code audits remain here. The knowledge base is a documentation dependency, not an app runtime dependency.

## Design decisions

- React, TypeScript, and Vite provide a client-only single-page app with fast local HMR.
- Production output is static. The `publish` branch contains the built app at its root for GitHub Pages.
- No backend is required. Recommendations use public EDHREC commander data, with Scryfall supplying card details and fallback popularity ordering; see [`docs/recommendation-design.md`](docs/recommendation-design.md).
- Deck creation starts empty. Users can choose a theme, combine colour identity filters, or search all commanders. Commander suggestions show aligned mana costs, including generic mana.
- Recommendations arrive in manual batches of four where possible, without dropping leftover candidates. Each card gets a 0-100 deck-fit score; only the strongest card gets a `Recommended` badge, and only at 45 or above.
- Power targets map to Commander brackets and tune safety filters; precon mode also excludes common fast mana.
- Batches include a creature when possible. Users can disable this once their creature count is high enough.
- Game Changers, tutors, and extra-turn cards are excluded by default. Users can disable each bracket-safety filter.
- Add, later, ignore, and more-like-this choices stay visible until the user requests the next batch. Deferred cards can return. Accepted and ignored cards do not.
- Alternate art uses Scryfall printings and appears only when more than one image exists. Selected set and collector number carry into exports.
- Export opens an in-app modal with Moxfield, plain-text, and CSV formats plus clipboard copy and file download. Print checklist opens the browser's print dialog with a black-on-white checklist of the whole deck or the cards still needed, grouped by type, with quantity, set, collector number and a tick box per line. Moxfield has no documented public URL for a prefilled import, so the app links to its deck importer.
- Copy share link puts the whole deck, printings and sideboard included, in the link's `#share=` fragment, so no server stores it. Opening the link shows a read-only preview; Copy to my decks asks before it replaces a deck in progress. The app validates and size-limits the fragment before it looks up any card.
- An owned-cards link hands over a whole collection in its `#owned=1.<payload>` fragment: unpadded base64url of raw-deflated CSV with the header `Quantity,Name`, up to 1,000,000 encoded characters and 2,000,000 decoded bytes. Opening it shows the Owned cards dialog with the list to review; nothing is saved until the player confirms, and saving can also turn on Owned cards only.
- **Only commanders I own** limits commander choice on the start screen and in Change commander: suggestions, name search, Random commander and partners. It is off by default and independent of Owned cards only. Owned commanders are matched in the browser against the local card index, so the owned list is never sent to a provider; theme and set filters search Scryfall and keep the owned results. A deck's current commander stays listed.
- Commander previews use native CSS Anchor Positioning so the full card stays attached to its thumbnail and flips when space is limited.
- Dark mode is the default, with a user-controlled light mode. Headings use Spectral and body copy uses DM Sans.
- Saved decks, autosaves, and recommendation history persist in IndexedDB (display preferences stay in `localStorage`); `Start over` clears the current deck after confirmation.

## Planned work

Planned work is tracked in [GitHub issues](https://github.com/tomcorke/mtg-commander-deck-creator/issues).

## Publishing

The `publish` branch is the GitHub Pages artifact branch. Publish only from a checked-out `main` branch, and never publish staged, unstaged, or untracked changes. Do not edit the published files by hand. The Vite build reads the fetched `origin/publish` ref to derive the app version, so fetch that branch before building. The `CNAME` and `.nojekyll` files must remain at the publish root.

Run the whole release in the same shell. These checks deliberately stop the release unless `main` is checked out and the source worktree is clean:

```bash
git switch main
git pull --ff-only origin main
git fetch origin publish
test "$(git branch --show-current)" = main
test -z "$(git status --porcelain)"
main_commit=$(git rev-parse HEAD)
main_short=$(git rev-parse --short HEAD)

pnpm install --frozen-lockfile
pnpm test
pnpm lint
pnpm typecheck
pnpm build

# Recheck after installing and building so no source change can enter the release.
test "$(git branch --show-current)" = main
test "$(git rev-parse HEAD)" = "$main_commit"
test -z "$(git status --porcelain)"

publish_worktree=../mtg-commander-deck-creator-publish
git worktree add --detach "$publish_worktree" origin/publish
git -C "$publish_worktree" rm -r --ignore-unmatch .
git -C "$publish_worktree" clean -fdx
cp -R dist/. "$publish_worktree"/
git -C "$publish_worktree" checkout HEAD -- CNAME .nojekyll
git -C "$publish_worktree" add -A
git -C "$publish_worktree" commit -m "Publish main@$main_short" -m "Source-main-commit: $main_commit"
git -C "$publish_worktree" push origin HEAD:publish
git worktree remove "$publish_worktree"
```

The cleanup commands are safe only in this dedicated temporary worktree. The publish commit subject and body identify the exact `main` commit used to produce the artifact. If the push fails, leave the worktree in place while investigating and remove it only after the publish succeeds. Configure GitHub Pages once to deploy from the `publish` branch root; the preserved `CNAME` points the site at `commander-creator.corke.dev`.
