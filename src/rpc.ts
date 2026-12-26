import {
  AddressLookupTableAccount,
  Connection,
  Keypair,
  Transaction,
  VersionedTransaction,
} from '@solana/web3.js';
import {
  evaluateTransaction,
  type AgentMandate,
  type PolicyVerdict,
  RollingSpendLedger,
} from './policy.js';

export interface LookupTableFetcher {
  getAddressLookupTable(
    accountKey: import('@solana/web3.js').PublicKey
  ): Promise<{ value: AddressLookupTableAccount | null }>;
}

/**
 * Fetches all on-chain Address Lookup Tables referenced by a v0 VersionedTransaction.
 * Legacy transactions return an empty array with zero RPC calls.
 */
export async function fetchLookupTablesForTx(
  connection: Pick<Connection, 'getAddressLookupTable'> | LookupTableFetcher,
  tx: Transaction | VersionedTransaction
): Promise<AddressLookupTableAccount[]> {
  if (tx instanceof Transaction) return [];
  const msg = tx.message;
  if (!('addressTableLookups' in msg) || msg.addressTableLookups.length === 0) {
    return [];
  }

  const results = await Promise.all(
    msg.addressTableLookups.map((lookup) => connection.getAddressLookupTable(lookup.accountKey))
  );

  const tables: AddressLookupTableAccount[] = [];
  for (const res of results) {
    if (res.value) tables.push(res.value);
  }
  return tables;
}

export class PolicyBlockedError extends Error {
  constructor(public readonly verdict: PolicyVerdict) {
    super(
      `SolGuard blocked transaction (risk ${verdict.riskScore}/100): ${verdict.violations
        .map((v) => v.code)
        .join(', ')}`
    );
    this.name = 'PolicyBlockedError';
  }
}

/**
 * Drop-in autonomous agent signer wrapper:
 * 1. Resolves on-chain ALTs (for v0 transactions)
 * 2. Evaluates the transaction against `mandate` + `ledger`
 * 3. Throws PolicyBlockedError before touching `signer` if any rule fails
 * 4. Signs and records the spend in `ledger` only when allowed
 */
export async function guardAndSign<T extends Transaction | VersionedTransaction>(
  tx: T,
  signer: Keypair,
  mandate: AgentMandate,
  ledger?: RollingSpendLedger,
  connection?: Pick<Connection, 'getAddressLookupTable'> | LookupTableFetcher,
  nowMs = Date.now()
): Promise<{ tx: T; verdict: PolicyVerdict }> {
  const lookupTables = connection ? await fetchLookupTablesForTx(connection, tx) : [];
  const verdict = evaluateTransaction(tx, mandate, ledger, nowMs, lookupTables);

  if (!verdict.allowed) {
    throw new PolicyBlockedError(verdict);
  }

  if (tx instanceof Transaction) {
    tx.partialSign(signer);
  } else {
    tx.sign([signer]);
  }

  if (ledger && verdict.totalLamportsOut > 0n) {
    ledger.record(verdict.totalLamportsOut, nowMs);
  }

  return { tx, verdict };
}
