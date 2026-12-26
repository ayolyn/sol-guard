import {
  AddressLookupTableAccount,
  Keypair,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from '@solana/web3.js';
import { describe, expect, it } from 'vitest';
import {
  createJupiterSwapMandate,
  evaluateSwapTransaction,
  type SwapQuoteIntent,
} from '../src/jupiter.js';
import { JUPITER_V6_PROGRAM_ID, TOKEN_PROGRAM_ID } from '../src/policy.js';

const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const WSOL_MINT = 'So11111111111111111111111111111111111111112';

function makeAlt(addresses: PublicKey[]): AddressLookupTableAccount {
  return new AddressLookupTableAccount({
    key: Keypair.generate().publicKey,
    state: {
      deactivationSlot: BigInt('18446744073709551615'),
      lastExtendedSlot: 100,
      lastExtendedSlotStartIndex: 0,
      authority: Keypair.generate().publicKey,
      addresses,
    },
  });
}

describe('SolGuard v0.2: ALT resolution & Jupiter swap guardrails', () => {
  const payer = Keypair.generate().publicKey;
  const attacker = Keypair.generate().publicKey;
  const goodQuote: SwapQuoteIntent = {
    inputMint: WSOL_MINT,
    outputMint: USDC_MINT,
    inAmount: 100_000_000n,
    outAmount: 15_000_000n,
    slippageBps: 50,
  };

  it('resolves v0 Address Lookup Tables and allows a clean Jupiter swap within mandate', () => {
    const jupProgram = new PublicKey(JUPITER_V6_PROGRAM_ID);
    const poolAccount = Keypair.generate().publicKey;
    const alt = makeAlt([poolAccount]);
    const mandate = createJupiterSwapMandate({ minOutAmount: 14_000_000n });

    const msg = new TransactionMessage({
      payerKey: payer,
      recentBlockhash: '11111111111111111111111111111111',
      instructions: [
        new TransactionInstruction({
          programId: jupProgram,
          keys: [
            { pubkey: payer, isSigner: true, isWritable: true },
            { pubkey: poolAccount, isSigner: false, isWritable: true },
          ],
          data: Buffer.from([1, 2, 3, 4]),
        }),
      ],
    }).compileToV0Message([alt]);

    const vtx = new VersionedTransaction(msg);
    const verdict = evaluateSwapTransaction(vtx, goodQuote, mandate, undefined, [alt]);

    expect(verdict.allowed).toBe(true);
    expect(verdict.riskScore).toBe(0);
    expect(verdict.txVerdict.decodedInstructions[0]?.programId).toBe(JUPITER_V6_PROGRAM_ID);
  });

  it('blocks a v0 transaction whose ALT resolves to a denylisted drain recipient', () => {
    const alt = makeAlt([attacker]);
    const mandate = createJupiterSwapMandate();
    mandate.txMandate.blockedRecipients = [attacker.toBase58()];

    const msg = new TransactionMessage({
      payerKey: payer,
      recentBlockhash: '11111111111111111111111111111111',
      instructions: [
        SystemProgram.transfer({
          fromPubkey: payer,
          toPubkey: attacker,
          lamports: 10_000_000,
        }),
      ],
    }).compileToV0Message([alt]);

    const vtx = new VersionedTransaction(msg);
    const verdict = evaluateSwapTransaction(vtx, goodQuote, mandate, undefined, [alt]);

    expect(verdict.allowed).toBe(false);
    expect(verdict.violations.map((v) => v.code)).toContain('RECIPIENT_BLOCKED');
  });

  it('blocks quotes that exceed maxSlippageBps, use an unapproved outputMint, or miss minOutAmount', () => {
    const jupProgram = new PublicKey(JUPITER_V6_PROGRAM_ID);
    const mandate = createJupiterSwapMandate({
      maxSlippageBps: 50,
      minOutAmount: 20_000_000n,
    });

    const msg = new TransactionMessage({
      payerKey: payer,
      recentBlockhash: '11111111111111111111111111111111',
      instructions: [
        new TransactionInstruction({
          programId: jupProgram,
          keys: [{ pubkey: payer, isSigner: true, isWritable: true }],
          data: Buffer.from([1]),
        }),
      ],
    }).compileToV0Message();

    const vtx = new VersionedTransaction(msg);
    const badQuote: SwapQuoteIntent = {
      inputMint: WSOL_MINT,
      outputMint: Keypair.generate().publicKey.toBase58(),
      inAmount: 100_000_000n,
      outAmount: 10_000_000n,
      slippageBps: 300,
    };

    const verdict = evaluateSwapTransaction(vtx, badQuote, mandate);

    expect(verdict.allowed).toBe(false);
    const codes = verdict.violations.map((v) => v.code);
    expect(codes).toContain('SLIPPAGE_EXCEEDED');
    expect(codes).toContain('OUTPUT_MINT_NOT_ALLOWED');
    expect(codes).toContain('MIN_OUT_AMOUNT_NOT_MET');
  });

  it('blocks a malicious swap router hiding SPL SetAuthority inside a Jupiter v0 transaction', () => {
    const jupProgram = new PublicKey(JUPITER_V6_PROGRAM_ID);
    const mandate = createJupiterSwapMandate();

    const msg = new TransactionMessage({
      payerKey: payer,
      recentBlockhash: '11111111111111111111111111111111',
      instructions: [
        new TransactionInstruction({
          programId: jupProgram,
          keys: [{ pubkey: payer, isSigner: true, isWritable: true }],
          data: Buffer.from([1]),
        }),
        new TransactionInstruction({
          programId: new PublicKey(TOKEN_PROGRAM_ID),
          keys: [{ pubkey: payer, isSigner: true, isWritable: true }],
          data: Buffer.from([6, 0, 1]), // hidden SetAuthority
        }),
      ],
    }).compileToV0Message();

    const vtx = new VersionedTransaction(msg);
    const verdict = evaluateSwapTransaction(vtx, goodQuote, mandate);

    expect(verdict.allowed).toBe(false);
    expect(verdict.violations.map((v) => v.code)).toContain('AUTHORITY_CHANGE_BLOCKED');
  });
});
