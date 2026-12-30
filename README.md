# SolGuard — Solana Autonomous Agent Pre-Sign Policy Engine

**Live Interactive Simulator:** https://ayolyn.github.io/sol-guard/

**SolGuard** is a lightweight, zero-custody TypeScript policy engine that inspects Solana `Transaction` and `VersionedTransaction` (v0 & legacy) instructions **before** an autonomous agent or wallet signs them.

## Why SolGuard?
Autonomous Solana agents and blind-signing swap routers frequently receive unsigned transactions from external APIs, MCP tools, or LLMs. Signing without pre-flight decoding exposes wallets to:
- Oversized SOL/token drains exceeding mandate limits
- Split-drain attacks (multiple small transfers bypassing per-tx caps)
- Hidden `SystemProgram.assign`, SPL `SetAuthority`, or `CloseAccount` authority hijacks
- Calls to unapproved programs or denylisted addresses

## Features (v0.4)
- Decodes both legacy `Transaction` and `VersionedTransaction` (v0) instructions — including **Address Lookup Table (ALT) resolution**
- **SPL Token & Token-2022 Delegate Guardrails (`src/policy.ts`)**: blocks `Approve` (tag 4), `ApproveChecked` (tag 13), and Token-2022 `InitializePermanentDelegate` (tag 35) drainer delegations by default (`DELEGATE_APPROVAL_BLOCKED`)
- **CLI Base64 Transaction Inspector (`src/cli.ts`)**: run `npm run inspect -- --tx <base64> [--json]` or `npm run inspect -- --demo` for CI/CD and MCP agent pre-sign auditing (exit `0` = allowed, exit `2` = blocked)
- **RPC ALT Auto-Fetcher & Drop-In Signer Wrapper (`src/rpc.ts`)**: `fetchLookupTablesForTx(connection, tx)` fetches on-chain ALTs automatically, and `guardAndSign(tx, signer, { connection, mandate, ledger })` evaluates policies before calling `signer.sign()`, throwing `PolicyBlockedError` on any violation
- **Jupiter v6 Swap Guardrails (`src/jupiter.ts`)**: enforces `maxSlippageBps`, `allowedOutputMints`, `minOutAmount`, and blocks hidden instructions inside router-built v0 swaps
- Enforces per-transaction and rolling 24-hour (`RollingSpendLedger`) lamport caps
- Enforces strict program allowlists and recipient allowlist/denylist rules
- Blocks `SystemProgram.assign`, SPL Token `SetAuthority`, and `CloseAccount` hijacks
- Interactive zero-dependency browser mandate simulator (`public/index.html`)
- Produces deterministic `PolicyVerdict` / `SwapGuardVerdict` objects (`allowed`, `riskScore`, `violations`, `decodedInstructions`)
- **16/16 Vitest unit tests** passing (`policy.test.ts`, `jupiter.test.ts`, `rpc.test.ts`, `token2022.test.ts`) with strict TypeScript (`tsc --noEmit`)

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
