import { describe, expect, it } from 'vitest';
import {
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from '@solana/web3.js';
import {
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createDefaultMandate,
  evaluateTransaction,
} from '../src/policy.js';
import { inspectBase64Transaction } from '../src/cli.js';

function makeApproveIx(programId: string, tag: 4 | 13, delegate: PublicKey, amount: bigint): TransactionInstruction {
  const data = Buffer.alloc(tag === 4 ? 9 : 10);
  data.writeUInt8(tag, 0);
  data.writeBigUInt64LE(amount, 1);
  const source = Keypair.generate().publicKey;
  const owner = Keypair.generate().publicKey;
  const mint = Keypair.generate().publicKey;
  const keys =
    tag === 4
      ? [
          { pubkey: source, isSigner: false, isWritable: true },
          { pubkey: delegate, isSigner: false, isWritable: false },
          { pubkey: owner, isSigner: true, isWritable: false },
        ]
      : [
          { pubkey: source, isSigner: false, isWritable: true },
          { pubkey: mint, isSigner: false, isWritable: false },
          { pubkey: delegate, isSigner: false, isWritable: false },
          { pubkey: owner, isSigner: true, isWritable: false },
        ];
  return new TransactionInstruction({
    programId: new PublicKey(programId),
    keys,
    data,
  });
}

describe('SolGuard v0.4 — SPL / Token-2022 Delegate Guardrails & CLI Inspector', () => {
  it('blocks SPL Token Approve (tag 4) drainer delegation by default', () => {
    const drainer = Keypair.generate().publicKey;
    const tx = new Transaction().add(makeApproveIx(TOKEN_PROGRAM_ID, 4, drainer, 9_999_999_999n));
    const verdict = evaluateTransaction(tx, createDefaultMandate());

    expect(verdict.allowed).toBe(false);
    expect(verdict.decodedInstructions[0]?.kind).toBe('spl_approve');
    expect(verdict.decodedInstructions[0]?.delegate).toBe(drainer.toBase58());
    expect(verdict.violations.some((v) => v.code === 'DELEGATE_APPROVAL_BLOCKED')).toBe(true);
  });

  it('blocks Token-2022 ApproveChecked (tag 13) and checks denylisted delegate if approvals opted in', () => {
    const drainer = Keypair.generate().publicKey;
    const tx = new Transaction().add(makeApproveIx(TOKEN_2022_PROGRAM_ID, 13, drainer, 500_000n));

    const blockedByDefault = evaluateTransaction(tx, createDefaultMandate());
    expect(blockedByDefault.allowed).toBe(false);
    expect(blockedByDefault.violations[0]?.code).toBe('DELEGATE_APPROVAL_BLOCKED');

    const optedInButDenylisted = evaluateTransaction(
      tx,
      createDefaultMandate({
        blockDelegateApprovals: false,
        blockedRecipients: [drainer.toBase58()],
      })
    );
    expect(optedInButDenylisted.allowed).toBe(false);
    expect(optedInButDenylisted.violations[0]?.code).toBe('RECIPIENT_BLOCKED');
  });

  it('blocks Token-2022 InitializePermanentDelegate (tag 35)', () => {
    const ix = new TransactionInstruction({
      programId: new PublicKey(TOKEN_2022_PROGRAM_ID),
      keys: [{ pubkey: Keypair.generate().publicKey, isSigner: false, isWritable: true }],
      data: Buffer.from([35]),
    });
    const verdict = evaluateTransaction(new Transaction().add(ix), createDefaultMandate());

    expect(verdict.allowed).toBe(false);
    expect(verdict.decodedInstructions[0]?.kind).toBe('token2022_permanent_delegate');
    expect(verdict.violations.some((v) => v.code === 'DELEGATE_APPROVAL_BLOCKED')).toBe(true);
  });

  it('inspectBase64Transaction audits serialized base64 transactions cleanly', () => {
    const payer = Keypair.generate().publicKey;
    const recipient = Keypair.generate().publicKey;
    const safeTx = new Transaction({
      feePayer: payer,
      recentBlockhash: '11111111111111111111111111111111',
    }).add(
      SystemProgram.transfer({
        fromPubkey: payer,
        toPubkey: recipient,
        lamports: 200_000_000, // 0.2 SOL
      })
    );
    const b64 = safeTx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64');
    const result = inspectBase64Transaction(b64, createDefaultMandate());

    expect(result.format).toBe('legacy');
    expect(result.verdict.allowed).toBe(true);
    expect(result.verdict.totalLamportsOut).toBe(200_000_000n);
  });
});
