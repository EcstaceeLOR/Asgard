"use client";

import { useState } from "react";
import { Allocation, Directory, TreasuryOverview, allocationAvailable, asBigInt, formatMoney, parseMoneyInput, parseMoneyOrZero } from "../../lib/api";
import { Choices, Done, SignedForm } from "./dialog";

interface FormProps {
  overview: TreasuryOverview;
  directory: Directory;
  onClose: () => void;
  onDone: (done: Done) => void;
}

const moneyIn = (overview: TreasuryOverview) => (value: bigint) => formatMoney(value, overview.asset.decimals, overview.asset.code);

/** Null while the amount is empty or half typed. Submitting explains what is wrong. */
function typed(value: string, decimals: number): bigint | null {
  try {
    return parseMoneyOrZero(value, decimals);
  } catch {
    return null;
  }
}

export function NewBudgetForm({ overview, directory, onClose, onDone }: FormProps) {
  const { code, decimals } = overview.asset;
  const money = moneyIn(overview);
  const unassigned = asBigInt(directory.contract?.unassignedAmount ?? "0");
  const richest = [...overview.allocations].sort((a, b) => (allocationAvailable(b) > allocationAvailable(a) ? 1 : -1))[0];
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [source, setSource] = useState(unassigned > 0n ? "" : richest?.id ?? "");
  const [amount, setAmount] = useState("");
  const [most, setMost] = useState("");
  const [backup, setBackup] = useState("");
  const [categories, setCategories] = useState<string[]>([]);
  const [payees, setPayees] = useState<string[]>([]);
  const from = overview.allocations.find((item) => item.id === source);
  const spare = from ? allocationAvailable(from) : unassigned;
  const total = typed(amount, decimals);

  return (
    <SignedForm
      title="New budget"
      intro="The money is set aside on Stellar the moment you sign."
      submitLabel="Create and sign"
      ready={categories.length > 0 && (total === null || total <= spare)}
      done={`${name.trim()} is ready to use.`}
      onClose={onClose}
      onDone={onDone}
      build={() => ({
        type: "create_budget", name: name.trim(), description: description.trim() || null, fromAllocationId: source || null,
        amount: parseMoneyInput(amount, decimals), maxPayment: parseMoneyInput(most, decimals),
        backupAmount: parseMoneyOrZero(backup || "0", decimals).toString(), categoryKeys: categories, recipientIds: payees,
      })}
    >
      <div className="form-grid">
        <label className="field"><span>Name</span>
          <input className="input" value={name} maxLength={60} placeholder="For example, Marketing" onChange={(event) => setName(event.target.value)} required />
        </label>
        <label className="field"><span>What it is for <em>optional</em></span>
          <input className="input" value={description} maxLength={160} onChange={(event) => setDescription(event.target.value)} />
        </label>
        <label className="field full"><span>Take the money from</span>
          <select className="input" value={source} onChange={(event) => setSource(event.target.value)}>
            {unassigned > 0n && <option value="">Money not in any budget ({money(unassigned)})</option>}
            {overview.allocations.map((item) => <option key={item.id} value={item.id}>{item.name} ({money(allocationAvailable(item))} left)</option>)}
          </select>
        </label>
        <label className="field"><span>Budget amount ({code})</span>
          <input className="input" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} required />
        </label>
        <label className="field"><span>Largest single payment ({code})</span>
          <input className="input" inputMode="decimal" value={most} onChange={(event) => setMost(event.target.value)} required />
        </label>
        <label className="field full"><span>Backup amount to lock ({code}) <em>optional</em></span>
          <input className="input" inputMode="decimal" value={backup} placeholder="0" onChange={(event) => setBackup(event.target.value)} />
        </label>
      </div>
      {from && total !== null && total > 0n && (
        <p className="responsive-note" role="status">
          {total > spare ? `${from.name} only has ${money(spare)} left to spend.` : `${from.name} will have ${money(spare - total)} left.`}
        </p>
      )}
      <Choices label="Types of spending it covers" hint="Choose at least one." chosen={categories} onChange={setCategories}
        options={directory.categories.map((item) => ({ value: item.key, label: item.name }))} />
      <Choices label="Who it can pay" hint="You can change this later." chosen={payees} onChange={setPayees}
        options={directory.payees.map((item) => ({ value: item.id, label: item.displayName }))} />
    </SignedForm>
  );
}

export function MoveMoneyForm({ overview, from: initial, onClose, onDone }: Omit<FormProps, "directory"> & { from: Allocation }) {
  const { code, decimals } = overview.asset;
  const money = moneyIn(overview);
  const [fromId, setFromId] = useState(initial.id);
  const [toId, setToId] = useState(overview.allocations.find((item) => item.id !== initial.id)?.id ?? "");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const find = (id: string) => overview.allocations.find((item) => item.id === id);
  const from = find(fromId);
  const to = find(toId);
  const spare = from ? allocationAvailable(from) : 0n;
  const total = typed(amount, decimals);

  return (
    <SignedForm
      title="Move money"
      intro="Only money that is not held, spent or locked as a backup amount can move."
      submitLabel="Move and sign"
      ready={fromId !== toId && (total === null || total <= spare)}
      done={`Moved ${total === null ? "the money" : money(total)} from ${from?.name} to ${to?.name}.`}
      onClose={onClose}
      onDone={onDone}
      build={() => ({ type: "move_money", fromAllocationId: fromId, toAllocationId: toId, amount: parseMoneyInput(amount, decimals), reason: reason.trim() })}
    >
      <div className="form-grid">
        <label className="field"><span>From</span>
          <select className="input" value={fromId} onChange={(event) => setFromId(event.target.value)}>
            {overview.allocations.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <label className="field"><span>To</span>
          <select className="input" value={toId} onChange={(event) => setToId(event.target.value)}>
            {overview.allocations.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <label className="field"><span>Amount ({code})</span>
          <input className="input" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} required />
        </label>
        <label className="field"><span>Reason</span>
          <input className="input" value={reason} maxLength={300} placeholder="For example, more design work" onChange={(event) => setReason(event.target.value)} required />
        </label>
      </div>
      <p className="responsive-note" role="status">
        {fromId === toId ? "Choose two different budgets."
          : total !== null && total > 0n && total <= spare && to ? `${from?.name} will have ${money(spare - total)} left, and ${to.name} ${money(allocationAvailable(to) + total)}.`
            : `${from?.name} has ${money(spare)} left to spend.`}
      </p>
    </SignedForm>
  );
}

export function PayeeForm({ overview, payee, onClose, onDone }: Omit<FormProps, "directory"> & { payee: Directory["payees"][number] | null }) {
  const [name, setName] = useState(payee?.displayName ?? "");
  const [address, setAddress] = useState(payee?.stellarAddress ?? "");
  const [budgets, setBudgets] = useState<string[]>(payee?.allocationIds ?? []);

  return (
    <SignedForm
      title={payee ? `Edit ${payee.displayName}` : "Add a payee"}
      intro="Asgard can only pay people on this list, and only from the budgets you choose."
      submitLabel="Save and sign"
      ready={budgets.length > 0}
      done={`${name.trim()} can now be paid.`}
      onClose={onClose}
      onDone={onDone}
      build={() => ({ type: "set_payee", name: name.trim(), address: address.trim(), allocationIds: budgets })}
    >
      <label className="field"><span>Name</span>
        <input className="input" value={name} maxLength={60} placeholder="For example, Ada Prints" onChange={(event) => setName(event.target.value)} required />
      </label>
      <label className="field"><span>Stellar wallet address</span>
        <input className="input input-address" value={address} placeholder="G…" spellCheck={false} autoComplete="off" pattern="\s*G[A-Z2-7]{55}\s*"
          title="A Stellar address starts with G and has 56 characters" readOnly={payee !== null} onChange={(event) => setAddress(event.target.value)} required />
      </label>
      <p className="responsive-note">
        {payee ? "The address cannot be edited. If they have a new wallet, remove this payee and add them again."
          : `Their wallet must already accept ${overview.asset.code}. Asgard checks this for you.`}
      </p>
      <Choices label="Budgets that can pay them" hint="Choose at least one." chosen={budgets} onChange={setBudgets}
        options={overview.allocations.map((item) => ({ value: item.id, label: item.name }))} />
    </SignedForm>
  );
}

export function RemovePayeeForm({ payee, onClose, onDone }: Pick<FormProps, "onClose" | "onDone"> & { payee: Directory["payees"][number] }) {
  return (
    <SignedForm
      title={`Remove ${payee.displayName}?`}
      intro={`Asgard will refuse any new payment to ${payee.displayName}. Payments already made stay in your history, and you can add them again later.`}
      submitLabel="Remove and sign"
      danger
      done={`${payee.displayName} can no longer be paid.`}
      onClose={onClose}
      onDone={onDone}
      build={() => ({ type: "set_payee", name: payee.displayName, address: payee.stellarAddress, allocationIds: [] })}
    >{null}</SignedForm>
  );
}

export function RemoveBudgetForm({ overview, budget, onClose, onDone }: Omit<FormProps, "directory"> & { budget: Allocation }) {
  const money = moneyIn(overview);
  const others = overview.allocations.filter((item) => item.id !== budget.id);
  const [toId, setToId] = useState(others[0]?.id ?? "");
  const held = asBigInt(budget.reservedAmount);
  const left = asBigInt(budget.limitAmount) - asBigInt(budget.spentAmount) - held;
  const to = others.find((item) => item.id === toId);

  return (
    <SignedForm
      title={`Remove ${budget.name}?`}
      intro="Nothing more can be paid from this budget, and this cannot be undone. Payments it already made stay in your history."
      submitLabel="Remove and sign"
      danger
      ready={held === 0n}
      done={`${budget.name} was removed.${left > 0n ? ` ${money(left)} ${to ? `moved to ${to.name}` : "is now outside your budgets"}.` : ""}`}
      onClose={onClose}
      onDone={onDone}
      build={() => ({ type: "remove_budget", allocationId: budget.id, toAllocationId: toId || null })}
    >
      {held > 0n ? (
        <p className="responsive-note" role="status">This budget is holding {money(held)} for a payment. Finish or refuse that payment first.</p>
      ) : left > 0n && (
        <label className="field"><span>Move the {money(left)} that is left to</span>
          <select className="input" value={toId} onChange={(event) => setToId(event.target.value)}>
            {others.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            <option value="">No budget yet, keep it aside</option>
          </select>
        </label>
      )}
    </SignedForm>
  );
}
