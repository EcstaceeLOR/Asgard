"use client";

import { Check, Copy, RefreshCw, Wallet, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Directory, TreasuryOverview, asBigInt, formatMoney, stellarExplorerUrl } from "../../lib/api";
import { TestMoneyButton } from "../getting-started";
import { unallocated } from "./forms";

/** All the money the contract holds, split into what budgets have claimed and what is still free. */
export function TotalBalance({ overview, directory, testMoney, onAdd, onRefresh }: {
  overview: TreasuryOverview;
  directory: Directory;
  testMoney: boolean;
  /** Missing when the viewer cannot change budgets. */
  onAdd: (() => void) | undefined;
  onRefresh: () => void;
}) {
  const [receiving, setReceiving] = useState(false);
  if (!directory.contract) return null;
  const { asset, treasury } = overview;
  const money = (value: bigint) => formatMoney(value, asset.decimals, asset.code);
  const balance = asBigInt(directory.contract.balance);
  const free = unallocated(directory);
  const missing = -asBigInt(directory.contract.unassignedAmount);

  return (
    <section className="panel panel-pad total-balance" aria-label="Total balance">
      <div className="balance-main">
        <span>Total balance</span>
        <strong>{money(balance)}</strong>
      </div>
      <div>
        <span>In budgets</span>
        <strong>{money(balance - free)}</strong>
      </div>
      <div className={free > 0n ? "balance-free" : undefined}>
        <span>Unallocated</span>
        <strong>{money(free)}</strong>
      </div>
      <div className="balance-actions">
        {testMoney && <TestMoneyButton asset={asset} small={free > 0n} onAdded={onRefresh} />}
        <button type="button" className="btn btn-secondary btn-small" onClick={() => setReceiving(true)}><Wallet size={15} aria-hidden="true" />Receive money</button>
        {onAdd && free > 0n && <button type="button" className="btn btn-primary btn-small" onClick={onAdd}>Add to a budget</button>}
      </div>
      {missing > 0n && (
        <p className="responsive-note balance-note">Your budgets add up to {money(missing)} more than you hold. The next {money(missing)} to arrive covers that first.</p>
      )}
      {receiving && treasury.sorobanContractId && (
        <ReceiveMoney address={treasury.sorobanContractId} network={treasury.network} code={asset.code}
          status={free > 0n ? `${money(free)} is unallocated and ready for a budget.` : "Nothing is unallocated yet."}
          onRefresh={onRefresh} onClose={() => setReceiving(false)} />
      )}
    </section>
  );
}

function ReceiveMoney({ address, network, code, status, onRefresh, onClose }: {
  address: string; network: TreasuryOverview["treasury"]["network"]; code: string; status: string; onRefresh: () => void; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <dialog ref={dialog} className="modal-card signed-form" aria-label="Receive money" onClose={onClose}>
      <button type="button" className="modal-close" onClick={onClose} aria-label="Close"><X size={18} /></button>
      <h2>Receive money</h2>
      <p className="modal-description">Anyone can send {code} to this address. It arrives as unallocated money, and you choose which budget gets it.</p>
      <div className="wallet-address-box">
        <code>{address}</code>
        <button type="button" className="btn btn-secondary btn-tiny" onClick={() => void copy()}>
          {copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}{copied ? "Copied" : "Copy"}
        </button>
      </div>
      <p className="responsive-note receive-note">
        This is a Stellar contract address, so it starts with C. The sender needs a wallet that can pay contracts, and must
        send {network === "testnet" ? `the test ${code} this workspace uses` : code}.{" "}
        <a href={stellarExplorerUrl(network, "contract", address)} target="_blank" rel="noreferrer">See it on Stellar</a>
      </p>
      <p className="receive-status" role="status">{status}</p>
      <div className="modal-actions">
        <button type="button" className="btn btn-secondary" onClick={onClose}>Close</button>
        <button type="button" className="btn btn-primary" onClick={onRefresh}><RefreshCw size={15} aria-hidden="true" />Check for new money</button>
      </div>
    </dialog>
  );
}
