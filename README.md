# SolGuard — Solana Autonomous Agent Pre-Sign Policy Engine

**SolGuard** is a lightweight, zero-custody TypeScript policy engine that inspects Solana `Transaction` and `VersionedTransaction` (v0 & legacy) instructions **before** an autonomous agent or wallet signs them.

## Why SolGuard?
Autonomous Solana agents and blind-signing swap routers frequently receive unsigned transactions from external APIs, MCP tools, or LLMs. Signing without pre-flight decoding exposes wallets to:
- Oversized SOL/token drains exceeding mandate limits
- Split-drain attacks (multiple small transfers bypassing per-tx caps)
- Hidden `SystemProgram.assign`, SPL `SetAuthority`, or `CloseAccount` authority hijacks
- Calls to unapproved programs or denylisted addresses

## Features (v0.3)
- Decodes both legacy `Transaction` and `VersionedTransaction` (v0) instructions — including **Address Lookup Table (ALT) resolution**
- **RPC ALT Auto-Fetcher & Drop-In Signer Wrapper (`src/rpc.ts`)**: `fetchLookupTablesForTx(connection, tx)` fetches on-chain ALTs automatically, and `guardAndSign(tx, signer, { connection, mandate, ledger })` evaluates policies before calling `signer.sign()`, throwing `PolicyBlockedError` on any violation
- **Jupiter v6 Swap Guardrails (`src/jupiter.ts`)**: enforces `maxSlippageBps`, `allowedOutputMints`, `minOutAmount`, and blocks hidden instructions inside router-built v0 swaps
- Enforces per-transaction and rolling 24-hour (`RollingSpendLedger`) lamport caps
- Enforces strict program allowlists and recipient allowlist/denylist rules
- Blocks `SystemProgram.assign`, SPL Token `SetAuthority`, and `CloseAccount` hijacks
- Interactive zero-dependency browser mandate simulator (`public/index.html`)
- Produces deterministic `PolicyVerdict` / `SwapGuardVerdict` objects (`allowed`, `riskScore`, `violations`, `decodedInstructions`)
- **12/12 Vitest unit tests** passing (`tests/policy.test.ts`, `tests/jupiter.test.ts`, `tests/rpc.test.ts`) with strict TypeScript (`tsc --noEmit`)

## Quick Start
```bash
npm install
npm test
npm run typecheck
npm run demo
```

## Example
```ts
import { createDefaultMandate, evaluateTransaction, RollingSpendLedger } from './src/policy.js';

const mandate = createDefaultMandate({
  maxLamportsPerTx: 500_000_000n,  // 0.5 SOL
  maxLamportsPerDay: 1_500_000_000n, // 1.5 SOL
});
const ledger = new RollingSpendLedger();
const verdict = evaluateTransaction(tx, mandate, ledger);

if (!verdict.allowed) {
  throw new Error(`Blocked by SolGuard: ${verdict.violations.map((v) => v.code).join(', ')}`);
}
```

## Author
- GitHub: `@ayolyn`
- Solana: `Fh3dgLtP9TQ71sCV5ebbEajriLPczAbsjVkJyesDRjgz`
