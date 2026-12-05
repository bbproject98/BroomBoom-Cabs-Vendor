import prisma from "@/lib/prisma";

export const MAX_UNSETTLED_BOOKINGS = 2;

export interface WalletTransactionRecord {
  id: string;
  vendorId: string;
  type: "penalty" | "credit" | "booking_due" | "settlement";
  title: string;
  refBookingId: string;
  reason: string;
  amount: number;
  date: string;
  balanceAfter: number;
  badge: string;
  badgeColor: string;
  driverInvolved?: string;
}

export interface VendorWalletState {
  vendorId: string;
  balance: number;
  unsettledBookingsCount: number;
  maxUnsettledBookings: number;
  remainingFreeBookings: number;
  amountDueToZero: number;
  mustPayToZero: boolean;
  totalSettled: number;
  rating: number;
  transactions: WalletTransactionRecord[];
}

export class WalletClearanceRequiredError extends Error {
  code = "WALLET_CLEARANCE_REQUIRED";
  balance: number;
  unsettledBookingsCount: number;
  amountDueToZero: number;

  constructor(balance: number, unsettledBookingsCount: number) {
    const due = Math.max(0, Math.round(Math.abs(Math.min(0, balance))));
    super(
      `Wallet clearance required: ${unsettledBookingsCount}/${MAX_UNSETTLED_BOOKINGS} bookings used. Pay ₹${due} to maintain ₹0 wallet balance before accepting the next booking.`
    );
    this.balance = balance;
    this.unsettledBookingsCount = unsettledBookingsCount;
    this.amountDueToZero = due;
  }
}

export function buildWalletClearancePayload(error: any) {
  if (!error || error.code !== "WALLET_CLEARANCE_REQUIRED") {
    return null;
  }
  return {
    success: false,
    code: "WALLET_CLEARANCE_REQUIRED",
    error: error.message,
    wallet: {
      balance: Number(error.balance || 0),
      unsettledBookingsCount: Number(error.unsettledBookingsCount || MAX_UNSETTLED_BOOKINGS),
      maxUnsettledBookings: MAX_UNSETTLED_BOOKINGS,
      amountDueToZero: Number(error.amountDueToZero || 0),
      mustPayToZero: true,
    },
  };
}

let walletTablesInitialized = false;

export async function ensureWalletTables(): Promise<void> {
  if (walletTablesInitialized) return;
  try {
    await prisma.$queryRawUnsafe(`
      CREATE TABLE IF NOT EXISTS vendor_wallets (
        vendor_id TEXT PRIMARY KEY,
        balance NUMERIC DEFAULT 0,
        unsettled_bookings_count INTEGER DEFAULT 0,
        total_settled NUMERIC DEFAULT 0,
        rating NUMERIC DEFAULT 5.0,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
      );
    `);

    await prisma.$queryRawUnsafe(`
      ALTER TABLE vendor_wallets ADD COLUMN IF NOT EXISTS rating NUMERIC DEFAULT 5.0;
    `);

    await prisma.$queryRawUnsafe(`
      CREATE TABLE IF NOT EXISTS vendor_booking_wallet_ledger (
        id TEXT PRIMARY KEY,
        vendor_id TEXT NOT NULL,
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        ref_booking_id TEXT,
        reason TEXT,
        amount NUMERIC NOT NULL,
        balance_after NUMERIC NOT NULL,
        badge TEXT,
        driver_involved TEXT,
        payment_method TEXT,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
      );
    `);

    await prisma.$queryRawUnsafe(`
      CREATE INDEX IF NOT EXISTS idx_vendor_booking_wallet_ledger_vendor
      ON vendor_booking_wallet_ledger(vendor_id, created_at DESC);
    `);

    walletTablesInitialized = true;
  } catch (err) {
    console.warn("[WALLET TABLES INIT WARN]", err);
  }
}

/**
 * Returns the highest percentage of the vendor's plan commission range:
 * - Silver (15-20%) -> 20%
 * - Gold (10-15%)   -> 15%
 * - Platinum (0%)   -> 0%
 */
export function getHighestPlanCommissionRate(planTier?: string): number {
  const tier = (planTier || "gold").trim().toLowerCase();
  if (tier.includes("silver")) return 20;
  if (tier.includes("platinum")) return 0;
  if (tier.includes("gold")) return 15;
  return 15;
}

/**
 * Computes the per-booking commission payable to accept an order:
 * Highest value of the vendor's plan commission range applied to the Driver Share Fare.
 */
export function calculateBookingAdvanceFee(
  driverShareFare: number,
  planTierOrPayout?: string | number
): number {
  const fare = Math.max(0, Math.round(Number(driverShareFare) || 0));
  if (fare <= 0) return 0;
  if (typeof planTierOrPayout === "string") {
    const rate = getHighestPlanCommissionRate(planTierOrPayout);
    return Math.round((fare * rate) / 100);
  }
  const payout = Math.round(Number(planTierOrPayout) || 0);
  const diff = Math.round(fare - payout);
  if (diff > 0) return diff;
  return Math.round((fare * getHighestPlanCommissionRate("gold")) / 100);
}

function getBadgeStyle(type: string): string {
  switch (type) {
    case "booking_due":
      return "bg-amber-100 text-amber-900 border-amber-300";
    case "settlement":
      return "bg-emerald-100 text-emerald-900 border-emerald-300";
    case "penalty":
      return "bg-rose-100 text-rose-900 border-rose-300";
    default:
      return "bg-blue-100 text-blue-900 border-blue-300";
  }
}

function formatTxnRow(row: any): WalletTransactionRecord {
  const type = (row.type || "credit") as WalletTransactionRecord["type"];
  return {
    id: row.id,
    vendorId: row.vendor_id,
    type,
    title: row.title,
    refBookingId: row.ref_booking_id || "-",
    reason: row.reason || "",
    amount: Math.round(Number(row.amount || 0)),
    date: row.created_at
      ? new Date(row.created_at).toLocaleString("en-IN", {
          day: "2-digit",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
        })
      : "Just now",
    balanceAfter: Math.round(Number(row.balance_after || 0)),
    badge: row.badge || type.toUpperCase(),
    badgeColor: getBadgeStyle(type),
    driverInvolved: row.driver_involved || undefined,
  };
}

async function ensureVendorWalletRow(vendorId: string): Promise<{
  balance: number;
  unsettledBookingsCount: number;
  totalSettled: number;
  rating: number;
}> {
  await ensureWalletTables();
  const normalizedId = vendorId.trim() || "VENDOR";

  await prisma.$queryRawUnsafe(
    `INSERT INTO vendor_wallets (vendor_id, balance, unsettled_bookings_count, total_settled, rating)
     VALUES ($1, 0, 0, 0, 5.0)
     ON CONFLICT (vendor_id) DO NOTHING;`,
    normalizedId
  );

  const rows: any = await prisma.$queryRawUnsafe(
    `SELECT balance, unsettled_bookings_count, total_settled, COALESCE(rating, 5.0) AS rating FROM vendor_wallets WHERE vendor_id = $1 LIMIT 1;`,
    normalizedId
  );

  const row = rows[0] || { balance: 0, unsettled_bookings_count: 0, total_settled: 0, rating: 5.0 };
  return {
    balance: Math.round(Number(row.balance || 0)),
    unsettledBookingsCount: Number(row.unsettled_bookings_count || 0),
    totalSettled: Math.round(Number(row.total_settled || 0)),
    rating: Number(Number(row.rating ?? 5.0).toFixed(2)),
  };
}

export async function getVendorWalletState(vendorId: string): Promise<VendorWalletState> {
  const normalizedId = vendorId.trim() || "VENDOR";
  const wallet = await ensureVendorWalletRow(normalizedId);

  const txnRows: any = await prisma.$queryRawUnsafe(
    `SELECT * FROM vendor_booking_wallet_ledger WHERE vendor_id = $1 ORDER BY created_at DESC LIMIT 50;`,
    normalizedId
  );

  const amountDueToZero = wallet.balance < 0 ? Math.abs(wallet.balance) : 0;
  const mustPayToZero = wallet.balance < 0;

  return {
    vendorId: normalizedId,
    balance: wallet.balance,
    unsettledBookingsCount: wallet.unsettledBookingsCount,
    maxUnsettledBookings: MAX_UNSETTLED_BOOKINGS,
    remainingFreeBookings: Math.max(0, MAX_UNSETTLED_BOOKINGS - wallet.unsettledBookingsCount),
    amountDueToZero,
    mustPayToZero,
    totalSettled: wallet.totalSettled,
    rating: wallet.rating,
    transactions: (txnRows || []).map(formatTxnRow),
  };
}

/**
 * Deducts a ₹500 timeout penalty or Admin cancellation fee from the vendor wallet,
 * locks next bookings until paid back to ₹0, and decreases profile rating.
 */
export async function recordPenaltyOrCancellationDebit(params: {
  vendorId: string;
  bookingId: string;
  amount: number;
  kind: "penalty" | "cancellation";
  reason: string;
  ratingDelta?: number;
}): Promise<VendorWalletState> {
  const normalizedId = params.vendorId.trim() || "VENDOR";
  const wallet = await ensureVendorWalletRow(normalizedId);
  const debit = Math.max(0, Math.round(Number(params.amount) || 0));
  const newBalance = wallet.balance - debit;
  const newUnsettledCount = Math.max(MAX_UNSETTLED_BOOKINGS, wallet.unsettledBookingsCount + 1);
  const delta = params.ratingDelta ?? 0.2;
  const newRating = Math.max(1.0, Number((wallet.rating - delta).toFixed(2)));

  await prisma.$queryRawUnsafe(
    `UPDATE vendor_wallets
     SET balance = $2,
         unsettled_bookings_count = $3,
         rating = $4,
         updated_at = NOW()
     WHERE vendor_id = $1;`,
    normalizedId,
    newBalance,
    newUnsettledCount,
    newRating
  );

  const txnId = `TXN-PEN-${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 900)}`;
  const title =
    params.kind === "penalty"
      ? `Penalty -₹${debit} (15-Min Assignment Missed #${params.bookingId})`
      : `Cancellation Fee -₹${debit} (#${params.bookingId})`;
  const badge = params.kind === "penalty" ? `PENALTY -₹${debit}` : `CANCELLED -₹${debit}`;

  await prisma.$queryRawUnsafe(
    `INSERT INTO vendor_booking_wallet_ledger (
      id, vendor_id, type, title, ref_booking_id, reason, amount, balance_after, badge
    ) VALUES ($1, $2, 'penalty', $3, $4, $5, $6, $7, $8);`,
    txnId,
    normalizedId,
    title,
    params.bookingId,
    params.reason,
    -debit,
    newBalance,
    badge
  );

  return getVendorWalletState(normalizedId);
}

/**
 * Checks that the vendor has no unpaid penalty/cancellation balance (< ₹0) before accepting a booking.
 * Advance commission is paid via Cashfree; wallet only tracks penalties & cancellations.
 */
export async function recordBookingDebitOnAccept(params: {
  vendorId: string;
  bookingId: string;
  totalFare: number;
  vendorPayout: number;
  driverShareFare?: number;
  planTier?: string;
  routeSummary: string;
  driverLabel?: string;
}): Promise<VendorWalletState> {
  const normalizedId = params.vendorId.trim() || "VENDOR";
  const effectiveState = await getVendorWalletState(normalizedId);
  if (effectiveState.mustPayToZero) {
    throw new WalletClearanceRequiredError(effectiveState.balance, effectiveState.unsettledBookingsCount);
  }
  return effectiveState;
}

/**
 * Credits a driver/vendor payment toward maintaining the ₹0 wallet baseline.
 * Resets unsettled_bookings_count to 0 once balance reaches >= 0.
 */
export async function settleVendorWalletPayment(params: {
  vendorId: string;
  amount: number;
  paymentRef?: string;
  method?: string;
}): Promise<VendorWalletState> {
  const normalizedId = params.vendorId.trim() || "VENDOR";
  const wallet = await ensureVendorWalletRow(normalizedId);
  const payAmount = Math.round(Number(params.amount || 0));

  if (!payAmount || payAmount <= 0) {
    throw new Error("Payment amount must be greater than ₹0");
  }

  const newBalance = wallet.balance + payAmount;
  const clearedToZero = newBalance >= 0;
  const newUnsettledCount = clearedToZero ? 0 : wallet.unsettledBookingsCount;
  const newTotalSettled = wallet.totalSettled + payAmount;

  await prisma.$queryRawUnsafe(
    `UPDATE vendor_wallets
     SET balance = $2,
         unsettled_bookings_count = $3,
         total_settled = $4,
         updated_at = NOW()
     WHERE vendor_id = $1;`,
    normalizedId,
    newBalance,
    newUnsettledCount,
    newTotalSettled
  );

  const ref = params.paymentRef || `SET-ZERO-${Date.now().toString().slice(-6)}`;
  const txnId = `TXN-SET-${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 900)}`;
  const methodLabel = params.method || "UPI / Payment Link";

  await prisma.$queryRawUnsafe(
    `INSERT INTO vendor_booking_wallet_ledger (
      id, vendor_id, type, title, ref_booking_id, reason, amount, balance_after, badge, payment_method
    ) VALUES ($1, $2, 'settlement', $3, $4, $5, $6, $7, $8, $9);`,
    txnId,
    normalizedId,
    clearedToZero ? "Wallet Settled to ₹0 Baseline" : "Partial Wallet Due Payment",
    ref,
    clearedToZero
      ? `Driver/vendor paid ₹${payAmount} via ${methodLabel} to maintain ₹0 wallet for upcoming bookings.`
      : `Partial payment of ₹${payAmount} via ${methodLabel} applied toward due balance.`,
    payAmount,
    newBalance,
    clearedToZero ? "MAINTAINED ₹0" : "PARTIAL PAYMENT",
    methodLabel
  );

  return getVendorWalletState(normalizedId);
}
