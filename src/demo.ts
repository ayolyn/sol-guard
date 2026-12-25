import {
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from '@solana/web3.js';
import {
  createDefaultMandate,
  evaluateTransaction,
  formatSol,
  RollingSpendLedger,
  TOKEN_PROGRAM_ID,
} from './policy.js';

const agent = Keypair.generate();
const treasury = Keypair.generate().publicKey;
const attacker = Keypair.generate().publicKey;

const mandate = createDefaultMandate({
  maxLamportsPerTx: BigInt(0.5 * LAMPORTS_PER_SOL),
  maxLamportsPerDay: BigInt(0.75 * LAMPORTS_PER_SOL),
  allowedRecipients: [treasury.toBase58()],
  blockedRecipients: [attacker.toBase58()],
});

const ledger = new RollingSpendLedger();

function printCase(label: string, tx: Transaction, recordIfAllowed = false) {
  const verdict = evaluateTransaction(tx, mandate, ledger);
  const status = verdict.allowed ? 'ALLOW' : 'BLOCK';
  console.log(`\n[${status}] ${label}`);
  console.log(`  Outflow: ${formatSol(verdict.totalLamportsOut)} | Risk Score: ${verdict.riskScore}/100`);
  for (const v of verdict.violations) {
    console.log(`  - (${v.severity.toUpperCase()}) ${v.code}: ${v.message}`);
  }
  if (verdict.allowed && recordIfAllowed) {
    ledger.record(verdict.totalLamportsOut);
  }
}

console.log('=== SolGuard: Solana Autonomous Agent Pre-Sign Policy Engine ===');
console.log(`Agent: ${agent.publicKey.toBase58()}`);
console.log(`Mandate: max ${formatSol(mandate.maxLamportsPerTx)}/tx, ${formatSol(mandate.maxLamportsPerDay)}/24h`);

// 1. Safe payout within mandate
const safeTx = new Transaction().add(
  SystemProgram.transfer({ fromPubkey: agent.publicKey, toPubkey: treasury, lamports: 0.4 * LAMPORTS_PER_SOL })
);
printCase('1. Legitimate 0.40 SOL payout to allowlisted treasury', safeTx, true);

// 2. Oversized drain attempt
const drainTx = new Transaction().add(
  SystemProgram.transfer({ fromPubkey: agent.publicKey, toPubkey: attacker, lamports: 2.0 * LAMPORTS_PER_SOL })
);
printCase('2. Blind-signed 2.00 SOL drain to attacker address', drainTx);

// 3. Authority hijack via SPL SetAuthority (tag 6)
const hijackTx = new Transaction().add(
  new TransactionInstruction({
    programId: new PublicKey(TOKEN_PROGRAM_ID),
    keys: [{ pubkey: agent.publicKey, isSigner: true, isWritable: true }],
    data: Buffer.from([6, 0, 1]),
  })
);
printCase('3. Hidden SPL Token SetAuthority instruction', hijackTx);

// 4. Split-drain exceeding rolling 24h cap (0.40 already spent + 0.40 = 0.80 > 0.75)
const splitDrainTx = new Transaction().add(
  SystemProgram.transfer({ fromPubkey: agent.publicKey, toPubkey: treasury, lamports: 0.4 * LAMPORTS_PER_SOL })
);
printCase('4. Second 0.40 SOL payout breaching 0.75 SOL rolling 24h cap', splitDrainTx);
