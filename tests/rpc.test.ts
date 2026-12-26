import {
  AddressLookupTableAccount,
  Keypair,
  LAMPORTS_PER_SOL,
  SystemProgram,
  Transaction,
  TransactionMessage,
  VersionedTransaction,
} from '@solana/web3.js';
import { describe, expect, it, vi } from 'vitest';
import { createDefaultMandate, RollingSpendLedger } from '../src/policy.js';
import { fetchLookupTablesForTx, guardAndSign, PolicyBlockedError } from '../src/rpc.js';

describe('SolGuard v0.3: RPC ALT fetcher & guardAndSign wrapper', () => {
  const signer = Keypair.generate();
  const treasury = Keypair.generate().publicKey;
  const attacker = Keypair.generate().publicKey;

  it('signs and records spend in RollingSpendLedger when allowed', async () => {
    const mandate = createDefaultMandate({
      maxLamportsPerTx: BigInt(0.5 * LAMPORTS_PER_SOL),
      maxLamportsPerDay: BigInt(0.75 * LAMPORTS_PER_SOL),
      allowedRecipients: [treasury.toBase58()],
    });
    const ledger = new RollingSpendLedger();
    const tx = new Transaction({
      feePayer: signer.publicKey,
      recentBlockhash: '11111111111111111111111111111111',
    }).add(
      SystemProgram.transfer({
        fromPubkey: signer.publicKey,
        toPubkey: treasury,
        lamports: 0.4 * LAMPORTS_PER_SOL,
      })
    );

    const { verdict } = await guardAndSign(tx, signer, mandate, ledger, undefined, 1_700_000_000_000);

    expect(verdict.allowed).toBe(true);
    expect(tx.signatures.some((s) => s.publicKey.equals(signer.publicKey) && s.signature !== null)).toBe(true);
    expect(ledger.spentLast24h(1_700_000_000_000)).toBe(400_000_000n);
  });

  it('refuses to sign and throws PolicyBlockedError when ALT resolves to blocked recipient', async () => {
    const altKey = Keypair.generate().publicKey;
    const alt = new AddressLookupTableAccount({
      key: altKey,
      state: {
        deactivationSlot: BigInt('18446744073709551615'),
        lastExtendedSlot: 10,
        lastExtendedSlotStartIndex: 0,
        authority: Keypair.generate().publicKey,
        addresses: [attacker],
      },
    });
    const fakeConn = {
      getAddressLookupTable: vi.fn().mockResolvedValue({ value: alt }),
    };

    const msg = new TransactionMessage({
      payerKey: signer.publicKey,
      recentBlockhash: '11111111111111111111111111111111',
      instructions: [
        SystemProgram.transfer({
          fromPubkey: signer.publicKey,
          toPubkey: attacker,
          lamports: 50_000_000,
        }),
      ],
    }).compileToV0Message([alt]);
    const vtx = new VersionedTransaction(msg);

    const tables = await fetchLookupTablesForTx(fakeConn, vtx);
    expect(tables).toHaveLength(1);
    expect(fakeConn.getAddressLookupTable).toHaveBeenCalledWith(altKey);

    const mandate = createDefaultMandate({
      blockedRecipients: [attacker.toBase58()],
    });
    const ledger = new RollingSpendLedger();

    await expect(guardAndSign(vtx, signer, mandate, ledger, fakeConn)).rejects.toThrow(PolicyBlockedError);
    // Ensure signature slot was never populated and ledger stayed at 0
    expect(vtx.signatures[0]?.every((b) => b === 0)).toBe(true);
    expect(ledger.spentLast24h()).toBe(0n);
  });
});
