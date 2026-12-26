import {
  AddressLookupTableAccount,
  SystemProgram,
  Transaction,
  VersionedTransaction,
} from '@solana/web3.js';
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  COMPUTE_BUDGET_PROGRAM_ID,
  createDefaultMandate,
  evaluateTransaction,
  JUPITER_V6_PROGRAM_ID,
  type AgentMandate,
  type PolicyVerdict,
  type PolicyViolation,
  RollingSpendLedger,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from './policy.js';

export interface SwapQuoteIntent {
  inputMint: string;
  outputMint: string;
  inAmount: bigint;
  outAmount: bigint;
  slippageBps: number;
}

export interface SwapMandate {
  maxSlippageBps: number;
  allowedOutputMints: string[];
  minOutAmount?: bigint;
  txMandate: AgentMandate;
}

export interface SwapPolicyViolation {
  code:
    | PolicyViolation['code']
    | 'SLIPPAGE_EXCEEDED'
    | 'OUTPUT_MINT_NOT_ALLOWED'
    | 'MIN_OUT_AMOUNT_NOT_MET'
    | 'UNRESOLVED_LOOKUP_TABLE';
  severity: 'high' | 'critical';
  message: string;
}

export interface SwapGuardVerdict {
  allowed: boolean;
  riskScore: number;
  txVerdict: PolicyVerdict;
  violations: SwapPolicyViolation[];
}

export function createJupiterSwapMandate(overrides?: Partial<SwapMandate>): SwapMandate {
  return {
    maxSlippageBps: 100, // 1.00%
    allowedOutputMints: [
      'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // USDC
      'So11111111111111111111111111111111111111112', // wSOL
    ],
    txMandate: createDefaultMandate({
      allowedPrograms: [
        SystemProgram.programId.toBase58(),
        TOKEN_PROGRAM_ID,
        TOKEN_2022_PROGRAM_ID,
        ASSOCIATED_TOKEN_PROGRAM_ID,
        COMPUTE_BUDGET_PROGRAM_ID,
        JUPITER_V6_PROGRAM_ID,
      ],
      maxInstructions: 12,
      blockAuthorityChanges: true,
    }),
    ...overrides,
  };
}

/**
 * Verifies BOTH the swap quote parameters (slippage, output mint, minOutAmount)
 * AND the returned unsigned transaction (including ALT-resolved instructions)
 * before an autonomous agent signs it.
 */
export function evaluateSwapTransaction(
  tx: Transaction | VersionedTransaction,
  quote: SwapQuoteIntent,
  swapMandate: SwapMandate,
  ledger?: RollingSpendLedger,
  lookupTables: AddressLookupTableAccount[] = [],
  nowMs = Date.now()
): SwapGuardVerdict {
  const txVerdict = evaluateTransaction(tx, swapMandate.txMandate, ledger, nowMs, lookupTables);
  const violations: SwapPolicyViolation[] = txVerdict.violations.map((v) => ({
    code: v.code,
    severity: v.severity,
    message: v.message,
  }));

  if (quote.slippageBps > swapMandate.maxSlippageBps) {
    violations.push({
      code: 'SLIPPAGE_EXCEEDED',
      severity: 'critical',
      message: `Quoted slippage (${quote.slippageBps} bps) exceeds mandate cap (${swapMandate.maxSlippageBps} bps).`,
    });
  }

  if (
    swapMandate.allowedOutputMints.length > 0 &&
    !swapMandate.allowedOutputMints.includes(quote.outputMint)
  ) {
    violations.push({
      code: 'OUTPUT_MINT_NOT_ALLOWED',
      severity: 'critical',
      message: `Output mint ${quote.outputMint} is not in the swap mandate allowlist.`,
    });
  }

  if (swapMandate.minOutAmount !== undefined && quote.outAmount < swapMandate.minOutAmount) {
    violations.push({
      code: 'MIN_OUT_AMOUNT_NOT_MET',
      severity: 'high',
      message: `Quoted output (${quote.outAmount}) is below minimum acceptable output (${swapMandate.minOutAmount}).`,
    });
  }

  for (const ix of txVerdict.decodedInstructions) {
    if (ix.programId.startsWith('unresolved-alt:') || ix.programId.startsWith('lookup:')) {
      violations.push({
        code: 'UNRESOLVED_LOOKUP_TABLE',
        severity: 'critical',
        message: `Instruction #${ix.index} references unresolved ALT key (${ix.programId}); refusing blind sign.`,
      });
    }
  }

  const riskScore = Math.min(
    100,
    violations.reduce((score, v) => score + (v.severity === 'critical' ? 50 : 25), 0)
  );

  return {
    allowed: violations.length === 0,
    riskScore,
    txVerdict,
    violations,
  };
}
