import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { AppError } from '../common/app-error';
import { ConfigStore } from '../config/config-store.module';
import { assertBalanced, capturePostings, payoutPostings, Posting, refundPostings, ReleaseMilestone, ReleaseScheme, releaseDue, releasePostings, splitEscrow } from './ledger';

interface OrderMoney {
  id: string;
  providerId: string;
  buyerCurrency: string;
  buyerTotalMinor: bigint;
  totalMinor: bigint;
  feeMinor: bigint;
  releasedMinor: bigint;
  escrowFrozen: boolean;
  freightMinor?: bigint;
  freightSettledMinor?: bigint;
  freightPartnerId?: string | null;
}

// Every movement of money goes through here, inside the caller's transaction, so ledger rows and order state
// commit together (BRL-10). The database also rejects an unbalanced transaction at commit.
@Injectable()
export class EscrowService {
  constructor(private config: ConfigStore) {}

  private async post(tx: Prisma.TransactionClient, order: OrderMoney, postings: Posting[]) {
    assertBalanced(postings);
    const txnId = randomUUID();
    await tx.ledgerEntry.createMany({
      data: postings.map((p) => ({ txnId, orderId: order.id, account: p.account, side: p.side, amountMinor: p.amountMinor, currency: order.buyerCurrency, memo: p.memo })),
    });
  }

  payout(tx: Prisma.TransactionClient, order: OrderMoney, amount: bigint, kind: 'PROVIDER' | 'LOGISTICS' = 'PROVIDER') {
    return this.post(tx, order, payoutPostings(amount, kind === 'LOGISTICS' ? 'LOGISTICS_PAYABLE' : 'PROVIDER_PAYABLE'));
  }

  capture(tx: Prisma.TransactionClient, order: OrderMoney, amount: bigint) {
    return this.post(tx, order, capturePostings(amount));
  }

  private async scheme(): Promise<ReleaseScheme> {
    const c = await this.config.get<{ scheme?: string; upfrontBps?: number }>('escrow.release', { scheme: 'RS-1' });
    return c.scheme === 'RS-2' ? { scheme: 'RS-2', upfrontBps: c.upfrontBps ?? 3_000 } : { scheme: 'RS-1' };
  }

  // Releases whatever the configured scheme owes at this milestone. Returns the amount released (0 if nothing was due).
  // Every release path funnels through here, so the dispute freeze is enforced in exactly one place.
  async release(tx: Prisma.TransactionClient, order: OrderMoney, milestone: ReleaseMilestone): Promise<bigint> {
    if (order.escrowFrozen) throw new AppError('ESCROW_FROZEN', 'Funds for this order are frozen by a dispute.', 409);
    const due = releaseDue(order.buyerTotalMinor, order.releasedMinor, await this.scheme(), milestone);
    if (due === 0n) return 0n;
    const split = splitEscrow(order.buyerTotalMinor, order.totalMinor, order.feeMinor);
    const freightDue = order.freightPartnerId ? (order.freightMinor ?? 0n) - (order.freightSettledMinor ?? 0n) : 0n;
    const postings = releasePostings(due, split, order.releasedMinor, order.releasedMinor + due === order.buyerTotalMinor, freightDue);
    const freight = postings.filter((p) => p.account === 'LOGISTICS_PAYABLE').reduce((a, p) => a + p.amountMinor, 0n);
    // The released total in the WHERE stops two concurrent releases from both paying out the same slice.
    const claimed = await tx.order.updateMany({
      where: { id: order.id, releasedMinor: order.releasedMinor, escrowFrozen: false },
      data: { releasedMinor: order.releasedMinor + due, ...(freight > 0n ? { freightSettledMinor: { increment: freight } } : {}) },
    });
    if (claimed.count !== 1) throw new AppError('ORDER_CHANGED', 'This order just changed. Refresh and try again.', 409);
    await this.post(tx, order, postings);
    const providerShare = postings.filter((p) => p.account === 'PROVIDER_PAYABLE').reduce((a, p) => a + p.amountMinor, 0n);
    if (providerShare > 0n) {
      await tx.payout.create({ data: { orderId: order.id, providerId: order.providerId, amountMinor: providerShare, currency: order.buyerCurrency } });
    }
    if (freight > 0n && order.freightPartnerId) {
      await tx.payout.create({ data: { orderId: order.id, providerId: order.freightPartnerId, kind: 'LOGISTICS', amountMinor: freight, currency: order.buyerCurrency } });
    }
    return due;
  }

  // A split decision (FR-DSP-04): the buyer gets buyerBps of what is still in escrow back, the provider is paid the rest
  // (less the platform fee and any freight owed, exactly as a normal release). Returns the amount to pay back to the buyer.
  async settleSplit(tx: Prisma.TransactionClient, order: OrderMoney, buyerBps: number): Promise<{ refund: bigint; released: bigint }> {
    if (!Number.isInteger(buyerBps) || buyerBps < 0 || buyerBps > 10_000) throw new AppError('VALIDATION_FAILED', 'The buyer share must be between 0 and 100 percent.', 400, [{ field: 'buyerPercent', issue: 'out_of_range' }]);
    const remaining = order.buyerTotalMinor - order.releasedMinor;
    if (remaining <= 0n) return { refund: 0n, released: 0n };
    const refund = (remaining * BigInt(buyerBps)) / 10_000n;
    const toProvider = remaining - refund;
    let releasedNow = 0n;
    if (toProvider > 0n) {
      const split = splitEscrow(order.buyerTotalMinor, order.totalMinor, order.feeMinor);
      const freightDue = order.freightPartnerId ? (order.freightMinor ?? 0n) - (order.freightSettledMinor ?? 0n) : 0n;
      const postings = releasePostings(toProvider, split, order.releasedMinor, refund === 0n, freightDue);
      const freight = postings.filter((p) => p.account === 'LOGISTICS_PAYABLE').reduce((a, p) => a + p.amountMinor, 0n);
      const claimed = await tx.order.updateMany({
        where: { id: order.id, releasedMinor: order.releasedMinor },
        data: { releasedMinor: order.releasedMinor + toProvider, ...(freight > 0n ? { freightSettledMinor: { increment: freight } } : {}) },
      });
      if (claimed.count !== 1) throw new AppError('ORDER_CHANGED', 'This order just changed. Refresh and try again.', 409);
      await this.post(tx, order, postings);
      const providerShare = postings.filter((p) => p.account === 'PROVIDER_PAYABLE').reduce((a, p) => a + p.amountMinor, 0n);
      if (providerShare > 0n) await tx.payout.create({ data: { orderId: order.id, providerId: order.providerId, amountMinor: providerShare, currency: order.buyerCurrency } });
      if (freight > 0n && order.freightPartnerId) await tx.payout.create({ data: { orderId: order.id, providerId: order.freightPartnerId, kind: 'LOGISTICS', amountMinor: freight, currency: order.buyerCurrency } });
      releasedNow = toProvider;
    }
    if (refund > 0n) {
      const claimed = await tx.order.updateMany({ where: { id: order.id, releasedMinor: order.releasedMinor + releasedNow }, data: { releasedMinor: order.buyerTotalMinor } });
      if (claimed.count !== 1) throw new AppError('ORDER_CHANGED', 'This order just changed. Refresh and try again.', 409);
      await this.post(tx, order, refundPostings(refund));
      await tx.payment.updateMany({ where: { orderId: order.id, status: 'CAPTURED' }, data: { status: 'REFUNDED' } });
    }
    return { refund, released: releasedNow };
  }

  // A capture for an order that cannot take it (already paid or cancelled): only that payment goes back, and the
  // order's own escrow and release counters are left alone.
  async refundStray(tx: Prisma.TransactionClient, order: OrderMoney, paymentId: string, amount: bigint) {
    await this.post(tx, order, refundPostings(amount));
    await tx.payment.update({ where: { id: paymentId }, data: { status: 'REFUNDED' } });
  }

  // Returns what is still in escrow to the buyer. `releasedMinor` then counts it as settled, so nothing can be released after. The caller asks the gateway to pay it back after the commit.
  async refund(tx: Prisma.TransactionClient, order: OrderMoney): Promise<bigint> {
    const remaining = order.buyerTotalMinor - order.releasedMinor;
    if (remaining <= 0n) return 0n;
    const claimed = await tx.order.updateMany({ where: { id: order.id, releasedMinor: order.releasedMinor }, data: { releasedMinor: order.buyerTotalMinor } });
    if (claimed.count !== 1) throw new AppError('ORDER_CHANGED', 'This order just changed. Refresh and try again.', 409);
    await this.post(tx, order, refundPostings(remaining));
    await tx.payment.updateMany({ where: { orderId: order.id, status: 'CAPTURED' }, data: { status: 'REFUNDED' } });
    return remaining;
  }
}
