import {
  AddressLookupTableAccount,
  PublicKey,
  SystemProgram,
  Transaction,
  VersionedTransaction,
} from '@solana/web3.js';

export const TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const TOKEN_2022_PROGRAM_ID = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
export const ASSOCIATED_TOKEN_PROGRAM_ID = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
export const COMPUTE_BUDGET_PROGRAM_ID = 'ComputeBudget111111111111111111111111111111';
export const JUPITER_V6_PROGRAM_ID = 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4';

export interface AgentMandate {
  /** Maximum SOL outflow (in lamports) allowed in a single transaction. */
  maxLamportsPerTx: bigint;
  /** Maximum cumulative SOL outflow (in lamports) allowed in a rolling 24h window. */
  maxLamportsPerDay: bigint;
  /** Allowed program IDs (base58). Any instruction targeting a program outside this list is blocked. */
  allowedPrograms: string[];
  /** Optional allowlist of recipient pubkeys (base58). If non-empty, SOL transfers must target one of these. */
  allowedRecipients?: string[];
  /** Denylist of recipient pubkeys (base58) that are always blocked. */
  blockedRecipients?: string[];
  /** Maximum number of instructions permitted in one transaction. */
  maxInstructions: number;
  /** Block authority-mutating / account-closing instructions (System Assign, SPL SetAuthority, CloseAccount). */
  blockAuthorityChanges: boolean;
  /** Block SPL Token & Token-2022 delegate approvals (Approve, ApproveChecked, InitializePermanentDelegate). */
  blockDelegateApprovals?: boolean;
}

export interface DecodedInstruction {
  index: number;
  programId: string;
  kind:
    | 'system_transfer'
    | 'system_assign'
    | 'system_other'
    | 'spl_transfer'
    | 'spl_approve'
    | 'spl_set_authority'
    | 'spl_close_account'
    | 'token2022_permanent_delegate'
    | 'spl_other'
    | 'compute_budget'
    | 'unknown_program';
  lamportsOut?: bigint;
  recipient?: string;
  delegate?: string;
  tokenAmount?: bigint;
}

export interface PolicyViolation {
  code:
    | 'PROGRAM_NOT_ALLOWED'
    | 'MAX_INSTRUCTIONS_EXCEEDED'
    | 'PER_TX_LIMIT_EXCEEDED'
    | 'DAILY_LIMIT_EXCEEDED'
    | 'RECIPIENT_BLOCKED'
    | 'RECIPIENT_NOT_ALLOWLISTED'
    | 'AUTHORITY_CHANGE_BLOCKED'
    | 'DELEGATE_APPROVAL_BLOCKED';
  severity: 'high' | 'critical';
  message: string;
  instructionIndex?: number;
}

export interface PolicyVerdict {
  allowed: boolean;
  riskScore: number;
  totalLamportsOut: bigint;
  decodedInstructions: DecodedInstruction[];
  violations: PolicyViolation[];
}

export interface SpendRecord {
  timestampMs: number;
  lamports: bigint;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Tracks rolling 24-hour spend so split-drain attacks cannot bypass per-tx caps. */
export class RollingSpendLedger {
  private records: SpendRecord[] = [];

  record(lamports: bigint, nowMs = Date.now()): void {
    if (lamports <= 0n) return;
    this.prune(nowMs);
    this.records.push({ timestampMs: nowMs, lamports });
  }

  spentLast24h(nowMs = Date.now()): bigint {
    this.prune(nowMs);
    return this.records.reduce((acc, r) => acc + r.lamports, 0n);
  }

  private prune(nowMs: number): void {
    const cutoff = nowMs - DAY_MS;
    this.records = this.records.filter((r) => r.timestampMs > cutoff);
  }
}

interface NormalizedInstruction {
  programId: string;
  accountKeys: string[];
  data: Uint8Array;
}

function readU32LE(data: Uint8Array, offset: number): number | null {
  if (data.length < offset + 4) return null;
  const view = new DataView(data.buffer, data.byteOffset + offset, 4);
  return view.getUint32(0, true);
}

function readU64LE(data: Uint8Array, offset: number): bigint | null {
  if (data.length < offset + 8) return null;
  const view = new DataView(data.buffer, data.byteOffset + offset, 8);
  return view.getBigUint64(0, true);
}

/**
 * Normalizes both legacy Transaction and VersionedTransaction (v0/legacy) into
 * a uniform instruction list, resolving Address Lookup Tables (ALTs) when supplied.
 */
export function extractInstructions(
  tx: Transaction | VersionedTransaction,
  lookupTables: AddressLookupTableAccount[] = []
): NormalizedInstruction[] {
  if (tx instanceof Transaction) {
    return tx.instructions.map((ix) => ({
      programId: ix.programId.toBase58(),
      accountKeys: ix.keys.map((k) => k.pubkey.toBase58()),
      data: new Uint8Array(ix.data),
    }));
  }

  const msg = tx.message;
  const resolvedKeys: string[] = msg.staticAccountKeys.map((k) => k.toBase58());

  if ('addressTableLookups' in msg && msg.addressTableLookups.length > 0) {
    const byKey = new Map(lookupTables.map((t) => [t.key.toBase58(), t]));
    const writableKeys: string[] = [];
    const readonlyKeys: string[] = [];

    for (const lookup of msg.addressTableLookups) {
      const table = byKey.get(lookup.accountKey.toBase58());
      for (const idx of lookup.writableIndexes) {
        const addr = table?.state.addresses[idx];
        writableKeys.push(addr ? addr.toBase58() : `unresolved-alt:${lookup.accountKey.toBase58()}:${idx}`);
      }
      for (const idx of lookup.readonlyIndexes) {
        const addr = table?.state.addresses[idx];
        readonlyKeys.push(addr ? addr.toBase58() : `unresolved-alt:${lookup.accountKey.toBase58()}:${idx}`);
      }
    }
    resolvedKeys.push(...writableKeys, ...readonlyKeys);
  }

  return msg.compiledInstructions.map((cix) => ({
    programId: resolvedKeys[cix.programIdIndex] ?? `lookup:${cix.programIdIndex}`,
    accountKeys: cix.accountKeyIndexes.map((idx) => resolvedKeys[idx] ?? `lookup:${idx}`),
    data: cix.data,
  }));
}

export function decodeInstruction(ix: NormalizedInstruction, index: number): DecodedInstruction {
  const sysId = SystemProgram.programId.toBase58();
  if (ix.programId === COMPUTE_BUDGET_PROGRAM_ID) {
    return { index, programId: ix.programId, kind: 'compute_budget' };
  }

  if (ix.programId === sysId) {
    const disc = readU32LE(ix.data, 0);
    // SystemInstruction::Transfer = 2, layout: [u32 disc][u64 lamports]
    if (disc === 2) {
      const lamports = readU64LE(ix.data, 4) ?? 0n;
      return {
        index,
        programId: ix.programId,
        kind: 'system_transfer',
        lamportsOut: lamports,
        recipient: ix.accountKeys[1],
      };
    }
    // SystemInstruction::Assign = 1 or AssignWithSeed = 10
    if (disc === 1 || disc === 10) {
      return { index, programId: ix.programId, kind: 'system_assign' };
    }
    return { index, programId: ix.programId, kind: 'system_other' };
  }

  if (ix.programId === TOKEN_PROGRAM_ID || ix.programId === TOKEN_2022_PROGRAM_ID) {
    const tag = ix.data[0];
    // SPL Token Transfer = 3, TransferChecked = 12
    if (tag === 3 || tag === 12) {
      return {
        index,
        programId: ix.programId,
        kind: 'spl_transfer',
        recipient: tag === 3 ? ix.accountKeys[1] : ix.accountKeys[2],
        tokenAmount: readU64LE(ix.data, 1) ?? undefined,
      };
    }
    // SPL Token Approve = 4 (accounts: [source, delegate, owner]), ApproveChecked = 13 ([source, mint, delegate, owner])
    if (tag === 4 || tag === 13) {
      return {
        index,
        programId: ix.programId,
        kind: 'spl_approve',
        delegate: tag === 4 ? ix.accountKeys[1] : ix.accountKeys[2],
        tokenAmount: readU64LE(ix.data, 1) ?? undefined,
      };
    }
    // SPL Token SetAuthority = 6
    if (tag === 6) {
      return { index, programId: ix.programId, kind: 'spl_set_authority' };
    }
    // SPL Token CloseAccount = 9
    if (tag === 9) {
      return { index, programId: ix.programId, kind: 'spl_close_account' };
    }
    // Token-2022 InitializePermanentDelegate = 35
    if (ix.programId === TOKEN_2022_PROGRAM_ID && tag === 35) {
      return { index, programId: ix.programId, kind: 'token2022_permanent_delegate' };
    }
    return { index, programId: ix.programId, kind: 'spl_other' };
  }

  return { index, programId: ix.programId, kind: 'unknown_program' };
}

/** Evaluates a Solana transaction against an AgentMandate before any private key signs it. */
export function evaluateTransaction(
  tx: Transaction | VersionedTransaction,
  mandate: AgentMandate,
  ledger?: RollingSpendLedger,
  nowMs = Date.now(),
  lookupTables: AddressLookupTableAccount[] = []
): PolicyVerdict {
  const raw = extractInstructions(tx, lookupTables);
  const decoded = raw.map((ix, i) => decodeInstruction(ix, i));
  const violations: PolicyViolation[] = [];

  const allowedPrograms = new Set(mandate.allowedPrograms);
  const allowedRecipients =
    mandate.allowedRecipients && mandate.allowedRecipients.length > 0
      ? new Set(mandate.allowedRecipients)
      : null;
  const blockedRecipients = new Set(mandate.blockedRecipients ?? []);

  if (decoded.length > mandate.maxInstructions) {
    violations.push({
      code: 'MAX_INSTRUCTIONS_EXCEEDED',
      severity: 'high',
      message: `Transaction has ${decoded.length} instructions (max allowed: ${mandate.maxInstructions}).`,
    });
  }

  let totalLamportsOut = 0n;

  for (const ix of decoded) {
    if (!allowedPrograms.has(ix.programId)) {
      violations.push({
        code: 'PROGRAM_NOT_ALLOWED',
        severity: 'critical',
        instructionIndex: ix.index,
        message: `Instruction #${ix.index} targets unapproved program ${ix.programId}.`,
      });
    }

    if (
      mandate.blockAuthorityChanges &&
      (ix.kind === 'system_assign' || ix.kind === 'spl_set_authority' || ix.kind === 'spl_close_account')
    ) {
      violations.push({
        code: 'AUTHORITY_CHANGE_BLOCKED',
        severity: 'critical',
        instructionIndex: ix.index,
        message: `Instruction #${ix.index} (${ix.kind}) mutates account authority or closes an account.`,
      });
    }

    if (
      mandate.blockDelegateApprovals !== false &&
      (ix.kind === 'spl_approve' || ix.kind === 'token2022_permanent_delegate')
    ) {
      violations.push({
        code: 'DELEGATE_APPROVAL_BLOCKED',
        severity: 'critical',
        instructionIndex: ix.index,
        message: `Instruction #${ix.index} (${ix.kind}) grants token delegate authority${ix.delegate ? ` to ${ix.delegate}` : ''}.`,
      });
    } else if (ix.delegate && blockedRecipients.has(ix.delegate)) {
      violations.push({
        code: 'RECIPIENT_BLOCKED',
        severity: 'critical',
        instructionIndex: ix.index,
        message: `Instruction #${ix.index} delegates token spending to denylisted address ${ix.delegate}.`,
      });
    }

    if (ix.kind === 'system_transfer' && ix.lamportsOut !== undefined) {
      totalLamportsOut += ix.lamportsOut;
    }

    if (ix.recipient) {
      if (blockedRecipients.has(ix.recipient)) {
        violations.push({
          code: 'RECIPIENT_BLOCKED',
          severity: 'critical',
          instructionIndex: ix.index,
          message: `Instruction #${ix.index} sends funds to denylisted recipient ${ix.recipient}.`,
        });
      } else if (allowedRecipients && !allowedRecipients.has(ix.recipient)) {
        violations.push({
          code: 'RECIPIENT_NOT_ALLOWLISTED',
          severity: 'high',
          instructionIndex: ix.index,
          message: `Instruction #${ix.index} sends funds to non-allowlisted recipient ${ix.recipient}.`,
        });
      }
    }
  }

  if (totalLamportsOut > mandate.maxLamportsPerTx) {
    violations.push({
      code: 'PER_TX_LIMIT_EXCEEDED',
      severity: 'critical',
      message: `Total SOL outflow (${totalLamportsOut} lamports) exceeds per-tx cap (${mandate.maxLamportsPerTx} lamports).`,
    });
  }

  const alreadySpent = ledger ? ledger.spentLast24h(nowMs) : 0n;
  if (alreadySpent + totalLamportsOut > mandate.maxLamportsPerDay) {
    violations.push({
      code: 'DAILY_LIMIT_EXCEEDED',
      severity: 'critical',
      message: `Projected 24h SOL outflow (${alreadySpent + totalLamportsOut} lamports) exceeds daily cap (${mandate.maxLamportsPerDay} lamports).`,
    });
  }

  const riskScore = Math.min(
    100,
    violations.reduce((score, v) => score + (v.severity === 'critical' ? 50 : 25), 0)
  );

  return {
    allowed: violations.length === 0,
    riskScore,
    totalLamportsOut,
    decodedInstructions: decoded,
    violations,
  };
}

export function createDefaultMandate(overrides?: Partial<AgentMandate>): AgentMandate {
  return {
    maxLamportsPerTx: 500_000_000n, // 0.5 SOL
    maxLamportsPerDay: 1_500_000_000n, // 1.5 SOL
    allowedPrograms: [
      SystemProgram.programId.toBase58(),
      TOKEN_PROGRAM_ID,
      TOKEN_2022_PROGRAM_ID,
      COMPUTE_BUDGET_PROGRAM_ID,
    ],
    maxInstructions: 6,
    blockAuthorityChanges: true,
    blockDelegateApprovals: true,
    ...overrides,
  };
}

export function formatSol(lamports: bigint): string {
  const whole = lamports / 1_000_000_000n;
  const frac = (lamports % 1_000_000_000n).toString().padStart(9, '0').slice(0, 4);
  return `${whole}.${frac} SOL`;
}

export function isValidSolanaAddress(address: string): boolean {
  try {
    new PublicKey(address);
    return true;
  } catch {
    return false;
  }
}
