import type { UserRole } from "./types.js";

export type MutationAction = "create_payment_request" | "approve_payment_request" | "reject_payment_request";

export function canPerformMutation(role: UserRole, action: MutationAction): boolean {
  if (role === "admin") return true;
  if (action === "create_payment_request") return role === "requester";
  return role === "approver";
}

export function isApprovalDecision(value: unknown): value is "approved" | "rejected" {
  return value === "approved" || value === "rejected";
}
