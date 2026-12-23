import type { Allocation, PaymentRequestStatus, ReservationStatus } from "./types.js";

const paymentTransitions: Record<PaymentRequestStatus, readonly PaymentRequestStatus[]> = {
  draft: ["pending_policy", "cancelled"],
  pending_policy: ["pending_approval", "rejected", "cancelled", "failed"],
  pending_approval: ["approved", "rejected", "cancelled", "expired"],
  approved: ["reserved", "cancelled", "expired", "failed"],
  reserved: ["settling", "cancelled", "expired", "failed"],
  settling: ["settled", "failed"],
  settled: [],
  rejected: [],
  cancelled: [],
  expired: [],
  failed: [],
};

const reservationTransitions: Record<ReservationStatus, readonly ReservationStatus[]> = {
  reserved: ["consumed", "released", "expired", "failed"],
  consumed: [],
  released: [],
  expired: [],
  failed: [],
};

export function canTransitionPayment(from: PaymentRequestStatus, to: PaymentRequestStatus): boolean {
  return paymentTransitions[from].includes(to);
}

export function canTransitionReservation(from: ReservationStatus, to: ReservationStatus): boolean {
  return reservationTransitions[from].includes(to);
}

export function allocationAvailableAmount(allocation: Pick<Allocation, "limitAmount" | "reservedAmount" | "spentAmount" | "protectedReserveFloor">): bigint {
  const available = allocation.limitAmount - allocation.reservedAmount - allocation.spentAmount - allocation.protectedReserveFloor;
  return available > 0n ? available : 0n;
}
