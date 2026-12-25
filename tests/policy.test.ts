import {
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from '@solana/web3.js';
import { describe, expect, it } from 'vitest';
import {
  createDefaultMandate,
  evaluateTransaction,
  formatSol,
  isValidSolanaAddress,
  RollingSpendLedger,
  TOKEN_PROGRAM_ID,
} from '../src/policy.js';

describe('SolGuard pre-sign policy engine', () => {
  const payer = Keypair.generate().publicKey;
  const recipient = Keypair.generate().publicKey;
  const attacker = Keypair.generate().publicKey;

  it('allows a valid SOL transfer within mandate and allowlist', () => {
    const mandate = createDefaultMandate({
      allowedRecipients: [recipient.toBase58()],
    });
    const tx = new Transaction().add(
      SystemProgram.transfer({
        fromPubkey: payer,
        toPubkey: recipient,
        lamports: 0.25 * LAMPORTS_PER_SOL,
      })
    );

    const verdict = evaluateTransaction(tx, mandate);

    expect(verdict.allowed).toBe(true);
    expect(verdict.riskScore).toBe(0);
    expect(verdict.totalLamportsOut).toBe(250_000_000n);
    expect(verdict.violations).toHaveLength(0);
  });

  it('blocks transactions exceeding maxLamportsPerTx', () => {
    const mandate = createDefaultMandate({ maxLamportsPerTx: 100_000_000n });
    const tx = new Transaction().add(
      SystemProgram.transfer({
        fromPubkey: payer,
        toPubkey: recipient,
        lamports: 200_000_000,
      })
    );

    const verdict = evaluateTransaction(tx, mandate);

    expect(verdict.allowed).toBe(false);
    expect(verdict.violations.some((v) => v.code === 'PER_TX_LIMIT_EXCEEDED')).toBe(true);
  });

  it('blocks split-drain attacks that exceed the rolling 24h cap', () => {
    const mandate = createDefaultMandate({
      maxLamportsPerTx: 500_000_000n,
      maxLamportsPerDay: 700_000_000n,
    });
    const ledger = new RollingSpendLedger();
    const t0 = 1_700_000_000_000;

    const tx = new Transaction().add(
      SystemProgram.transfer({
        fromPubkey: payer,
        toPubkey: recipient,
        lamports: 400_000_000,
      })
    );

    expect(evaluateTransaction(tx, mandate, ledger, t0).allowed).toBe(true);
    ledger.record(400_000_000n, t0);

    // 1 hour later: 400M + 400M = 800M > 700M cap -> BLOCKED
    const second = evaluateTransaction(tx, mandate, ledger, t0 + 3600_000);
    expect(second.allowed).toBe(false);
    expect(second.violations.some((v) => v.code === 'DAILY_LIMIT_EXCEEDED')).toBe(true);

    // 25 hours later: previous spend expired -> ALLOWED again
    const nextDay = evaluateTransaction(tx, mandate, ledger, t0 + 25 * 3600_000);
    expect(nextDay.allowed).toBe(true);
  });

  it('decodes VersionedTransaction v0 messages and blocks unapproved programs & denylisted recipients', () => {
    const unknownProgram = Keypair.generate().publicKey;
    const mandate = createDefaultMandate({
      blockedRecipients: [attacker.toBase58()],
    });

    const msg = new TransactionMessage({
      payerKey: payer,
      recentBlockhash: '11111111111111111111111111111111',
      instructions: [
        SystemProgram.transfer({ fromPubkey: payer, toPubkey: attacker, lamports: 50_000_000 }),
        new TransactionInstruction({ programId: unknownProgram, keys: [], data: Buffer.from([1, 2, 3]) }),
      ],
    }).compileToV0Message();

    const vtx = new VersionedTransaction(msg);
    const verdict = evaluateTransaction(vtx, mandate);

    expect(verdict.allowed).toBe(false);
    expect(verdict.violations.map((v) => v.code)).toContain('RECIPIENT_BLOCKED');
    expect(verdict.violations.map((v) => v.code)).toContain('PROGRAM_NOT_ALLOWED');
    expect(verdict.riskScore).toBe(100);
  });

  it('blocks hidden SPL SetAuthority and CloseAccount authority hijacks', () => {
    const mandate = createDefaultMandate();
    const tx = new Transaction().add(
      new TransactionInstruction({
        programId: new PublicKey(TOKEN_PROGRAM_ID),
        keys: [{ pubkey: payer, isSigner: true, isWritable: true }],
        data: Buffer.from([6, 0, 1]), // SetAuthority
      }),
      new TransactionInstruction({
        programId: new PublicKey(TOKEN_PROGRAM_ID),
        keys: [{ pubkey: payer, isSigner: true, isWritable: true }],
        data: Buffer.from([9]), // CloseAccount
      })
    );

    const verdict = evaluateTransaction(tx, mandate);

    expect(verdict.allowed).toBe(false);
    expect(verdict.violations.filter((v) => v.code === 'AUTHORITY_CHANGE_BLOCKED')).toHaveLength(2);
  });

  it('enforces maxInstructions and exposes formatting/address helpers', () => {
    const mandate = createDefaultMandate({ maxInstructions: 1 });
    const tx = new Transaction().add(
      SystemProgram.transfer({ fromPubkey: payer, toPubkey: recipient, lamports: 1_000 }),
      SystemProgram.transfer({ fromPubkey: payer, toPubkey: recipient, lamports: 1_000 })
    );

    const verdict = evaluateTransaction(tx, mandate);
    expect(verdict.allowed).toBe(false);
    expect(verdict.violations.some((v) => v.code === 'MAX_INSTRUCTIONS_EXCEEDED')).toBe(true);
    expect(formatSol(1_250_000_000n)).toBe('1.2500 SOL');
    expect(isValidSolanaAddress(payer.toBase58())).toBe(true);
    expect(isValidSolanaAddress('not-a-pubkey')).toBe(false);
  });
});
