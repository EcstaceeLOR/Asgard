"use client";

import { useEffect, useState } from "react";
import { AgentStatus, TreasuryOverview, apiGet, asBigInt, formatMoney } from "../lib/api";

/** Who has to say yes before a budget pays, including any limit already signed for the agent. */
export function ApprovalRule({ allocationId, required, asset }: { allocationId: string; required: boolean; asset: TreasuryOverview["asset"] }) {
  const [status, setStatus] = useState<AgentStatus | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    apiGet<AgentStatus>("/api/v1/agent", controller.signal).then(setStatus).catch(() => undefined);
    return () => controller.abort();
  }, []);

  if (!required) return <>No approval is needed for this budget.</>;
  if (!status) return <>The financial manager must approve, unless they signed a limit for the agent.</>;
  const limit = status.limits.find((item) => item.allocationId === allocationId && item.active);
  const left = limit ? asBigInt(limit.totalLimit) - asBigInt(limit.spent) : 0n;
  if (!limit || left <= 0n) return <>The financial manager must approve before money is sent.</>;
  const each = asBigInt(limit.maxPayment) < left ? asBigInt(limit.maxPayment) : left;
  return <>The agent can pay up to {formatMoney(each, asset.decimals, asset.code)} at a time, within the limit the financial manager signed. They must approve everything else.</>;
}
