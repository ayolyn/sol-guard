# Build Station: Winter Challenge | Race Updates — Submission Kit

**Bounty:** [Build Station: Winter Challenge | Race Updates (1,000 USDC / 15 Winners)](https://superteam.fun/earn/listing/build-station-winter-challenge-race-updates)  
**Deadline:** Jan 19, 2027  
**Solana Payout Wallet:** `Fh3dgLtP9TQ71sCV5ebbEajriLPczAbsjVkJyesDRjgz`  
**Repo:** `https://github.com/ayolyn/sol-guard`

---

## Step 1: Register / Attend 1 Online Session (Required)
- Register your project at `https://vn.superteam.fun/winter-challenge/` or RSVP to 1 online session at `https://luma.com/superteam-vietnam`.

## Step 2: Record a 60–90 Second Screen-Recording Video
Open a terminal in `sol-guard` and run `npm test && npm run demo` while recording your screen and speaking this script:

> **0:00–0:15 (Problem):** "Hi everyone! For the Winter Challenge, I built **SolGuard** — a pre-sign safety policy engine for Solana autonomous agents. When an agent receives an unsigned transaction from an API or MCP tool, blind-signing can drain the wallet or hijack token authority."
>
> **0:15–0:40 (Live Demo):** *(Run `npm run demo`)* "Here's SolGuard evaluating 4 real `@solana/web3.js` transactions against an on-device mandate (0.5 SOL per tx, 0.75 SOL per 24 hours). Case 1 is a valid 0.40 SOL payout to an allowlisted treasury — ALLOWED. Case 2 tries to drain 2.0 SOL to an attacker — BLOCKED. Case 3 sneaks in an SPL Token `SetAuthority` instruction — BLOCKED. Case 4 tries a split-drain of a second 0.40 SOL transfer within 24 hours — BLOCKED by our rolling spend ledger."
>
> **0:40–0:55 (Tests & Learning):** *(Run `npm test`)* "All 6 Vitest tests pass, including decoding v0 `VersionedTransaction` compiled instructions. The biggest lesson this week was handling v0 compiled account indexes alongside legacy `Transaction` objects."
>
> **0:55–1:05 (Next Step):** "Next up, I'm adding Address Lookup Table (ALT) resolution and Jupiter swap slippage verification. Code is open source at github.com/ayolyn/sol-guard!"

## Step 3: Post on X / LinkedIn / Facebook
Copy-paste this post with your video attached:

> Shipping Race Update #1 for **SolGuard** — a pre-sign transaction policy engine for Solana autonomous agents (`Transaction` + v0 `VersionedTransaction`).
>
> What works today:
> - Per-tx & rolling 24h SOL spend caps (blocks split-drain attacks)
> - Program allowlists & recipient denylist/allowlist enforcement
> - Blocks hidden `SystemProgram.assign`, SPL `SetAuthority`, and `CloseAccount` hijacks
> - Full Vitest test suite + CLI demo
>
> Repo: https://github.com/ayolyn/sol-guard
>
> @SuperteamVN @solana #WinterChallenge #RaceUpdates

## Step 4: Submit on Superteam Earn
Once your Superteam Earn profile is created, submit your video post link + `https://github.com/ayolyn/sol-guard` + session/registration details on:
`https://superteam.fun/earn/listing/build-station-winter-challenge-race-updates`
