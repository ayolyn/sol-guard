import { Keypair, SystemProgram, Transaction, VersionedTransaction } from '@solana/web3.js';
import {
  AgentMandate,
  PolicyVerdict,
  createDefaultMandate,
  evaluateTransaction,
  formatSol,
} from './policy.js';

export interface InspectResult {
  format: 'legacy' | 'versioned';
  verdict: PolicyVerdict;
}

/**
 * Deserializes a base64-encoded Solana Transaction (legacy or v0 VersionedTransaction)
 * and evaluates it against a SolGuard AgentMandate without signing or broadcasting.
 */
export function inspectBase64Transaction(
  base64Tx: string,
  mandate: AgentMandate = createDefaultMandate()
): InspectResult {
  const bytes = Buffer.from(base64Tx.trim(), 'base64');
  let tx: Transaction | VersionedTransaction;
  let format: 'legacy' | 'versioned';

  try {
    tx = VersionedTransaction.deserialize(bytes);
    format = tx.version === 'legacy' ? 'legacy' : 'versioned';
  } catch {
    tx = Transaction.from(bytes);
    format = 'legacy';
  }

  return {
    format,
    verdict: evaluateTransaction(tx, mandate),
  };
}

function serializeVerdict(result: InspectResult): string {
  return JSON.stringify(
    result,
    (_k, v) => (typeof v === 'bigint' ? v.toString() : v),
    2
  );
}

function runCli(argv: string[]): number {
  const txFlagIdx = argv.indexOf('--tx');
  const jsonMode = argv.includes('--json');
  const maxSolIdx = argv.indexOf('--max-sol');

  const maxLamportsPerTx =
    maxSolIdx !== -1 && argv[maxSolIdx + 1]
      ? BigInt(Math.round(Number(argv[maxSolIdx + 1]) * 1_000_000_000))
      : 500_000_000n;

  const mandate = createDefaultMandate({ maxLamportsPerTx });

  let b64: string;
  const txArg = txFlagIdx !== -1 ? argv[txFlagIdx + 1] : undefined;
  if (txArg) {
    b64 = txArg;
  } else if (argv.includes('--demo')) {
    const payer = Keypair.generate().publicKey;
    const recipient = Keypair.generate().publicKey;
    const demoTx = new Transaction({
      feePayer: payer,
      recentBlockhash: '11111111111111111111111111111111',
    }).add(
      SystemProgram.transfer({
        fromPubkey: payer,
        toPubkey: recipient,
        lamports: 100_000_000, // 0.1 SOL
      })
    );
    b64 = demoTx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64');
  } else {
    console.error('Usage: npm run inspect -- --tx <base64-transaction> [--max-sol 0.5] [--json]');
    console.error('       npm run inspect -- --demo [--json]');
    return 1;
  }

  const result = inspectBase64Transaction(b64, mandate);
  if (jsonMode) {
    console.log(serializeVerdict(result));
  } else {
    const { verdict } = result;
    console.log(`SolGuard CLI Audit (${result.format} tx)`);
    console.log(`Verdict:      ${verdict.allowed ? 'ALLOWED' : 'BLOCKED'}`);
    console.log(`Risk Score:   ${verdict.riskScore}/100`);
    console.log(`SOL Outflow:  ${formatSol(verdict.totalLamportsOut)}`);
    console.log(`Instructions: ${verdict.decodedInstructions.length}`);
    for (const v of verdict.violations) {
      console.log(`  - [${v.severity.toUpperCase()}] ${v.code}: ${v.message}`);
    }
  }

  return result.verdict.allowed ? 0 : 2;
}

if (process.argv[1] && process.argv[1].endsWith('cli.ts')) {
  process.exitCode = runCli(process.argv.slice(2));
}
