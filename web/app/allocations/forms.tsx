"use client";

import { Hourglass } from "lucide-react";
import { useState } from "react";
import { Allocation, Directory, TreasuryOverview, allocationAvailable, asBigInt, formatMoney, parseMoneyInput, parseMoneyOrZero } from "../../lib/api";
import { useWorkspace } from "../../lib/workspace";
import { Choices, Done, SignedForm } from "./dialog";

interface FormProps {
  overview: TreasuryOverview;
  directory: Directory;
  onClose: () => void;
  onDone: (done: Done) => void;
}

/** Money that is in no budget yet. */
export function unallocated(directory: Directory | null): bigint {
  const amount = asBigInt(directory?.contract?.unassignedAmount ?? "0");
  return amount > 0n ? amount : 0n;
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
  const spare = unallocated(directory);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [most, setMost] = useState("");
  const [backup, setBackup] = useState("");
  const [categories, setCategories] = useState<string[]>([]);
  const [payees, setPayees] = useState<string[]>([]);
  const total = spare > 0n && amount.trim() ? typed(amount, decimals) : 0n;

  return (
    <SignedForm
      title="New budget"
      intro="A budget is funded only from unallocated money. It never takes money from your other budgets."
      submitLabel="Create and sign"
      ready={categories.length > 0 && (total === null || total <= spare)}
      done={total ? `${name.trim()} is ready to use.` : `${name.trim()} is created and waiting for money.`}
      onClose={onClose}
      onDone={onDone}
      build={() => ({
        type: "create_budget", name: name.trim(), description: description.trim() || null,
        amount: parseMoneyOrZero(spare > 0n ? amount || "0" : "0", decimals).toString(), maxPayment: parseMoneyInput(most, decimals),
        backupAmount: parseMoneyOrZero(spare > 0n ? backup || "0" : "0", decimals).toString(), categoryKeys: categories, recipientIds: payees,
      })}
    >
      <div className="form-grid">
        <label className="field"><span>Name</span>
          <input className="input" value={name} maxLength={60} placeholder="For example, Marketing" onChange={(event) => setName(event.target.value)} required />
        </label>
        <label className="field"><span>What it is for <em>optional</em></span>
          <input className="input" value={description} maxLength={160} onChange={(event) => setDescription(event.target.value)} />
        </label>
        {spare > 0n ? (
          <label className="field"><span>Budget amount ({code}) <em>optional</em></span>
            <input className="input" inputMode="decimal" value={amount} placeholder="0" onChange={(event) => setAmount(event.target.value)} />
          </label>
        ) : (
          <p className="waiting-note full" role="status">
            <Hourglass size={17} aria-hidden="true" />
            <span>All your money is already in budgets. You can still create this one. It will wait until money arrives and you add some to it.</span>
          </p>
        )}
        <label className={spare > 0n ? "field" : "field full"}><span>Largest single payment ({code})</span>
          <input className="input" inputMode="decimal" value={most} onChange={(event) => setMost(event.target.value)} required />
        </label>
        {spare > 0n && (
          <label className="field full"><span>Backup amount to lock ({code}) <em>optional</em></span>
            <input className="input" inputMode="decimal" value={backup} placeholder="0" onChange={(event) => setBackup(event.target.value)} />
          </label>
        )}
      </div>
      {spare > 0n && (
        <p className="responsive-note" role="status">
          {total !== null && total > spare ? `You only have ${money(spare)} unallocated.`
            : `${money(spare - (total ?? 0n))} will stay unallocated.${total ? "" : " Leave the amount empty to add money later."}`}
        </p>
      )}
      <Choices label="Types of spending it covers" hint="Choose at least one." chosen={categories} onChange={setCategories}
        options={directory.categories.map((item) => ({ value: item.key, label: item.name }))} />
      <Choices label="Who it can pay" hint="You can change this later." chosen={payees} onChange={setPayees}
        options={directory.payees.map((item) => ({ value: item.id, label: item.displayName }))} />
    </SignedForm>
  );
}

export function AddMoneyForm({ overview, directory, budget, onClose, onDone }: FormProps & { budget: Allocation }) {
  const { code, decimals } = overview.asset;
  const money = moneyIn(overview);
  const spare = unallocated(directory);
  const [budgetId, setBudgetId] = useState(budget.id);
  const [amount, setAmount] = useState("");
  const chosen = overview.allocations.find((item) => item.id === budgetId) ?? budget;
  const total = typed(amount, decimals);

  return (
    <SignedForm
      title="Add money to a budget"
      intro={`You have ${money(spare)} that is not in any budget.`}
      submitLabel="Add and sign"
      ready={total === null || total <= spare}
      done={`Added ${total === null ? "the money" : money(total)} to ${chosen.name}.`}
      onClose={onClose}
      onDone={onDone}
      build={() => ({ type: "add_money", allocationId: budgetId, amount: parseMoneyInput(amount, decimals) })}
    >
      <div className="form-grid">
        <label className="field"><span>Budget</span>
          <select className="input" value={budgetId} onChange={(event) => setBudgetId(event.target.value)}>
            {overview.allocations.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <label className="field"><span>Amount ({code})</span>
          <input className="input" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} required />
        </label>
      </div>
      {total !== null && total > 0n && (
        <p className="responsive-note" role="status">
          {total > spare ? `You only have ${money(spare)} unallocated.` : `${chosen.name} will have ${money(allocationAvailable(chosen) + total)} left to spend.`}
        </p>
      )}
    </SignedForm>
  );
}

export function PayeeForm({ overview, directory, payee, onClose, onDone }: FormProps & { payee: Directory["payees"][number] | null }) {
  const { workspace } = useWorkspace();
  const practice = payee ? [] : workspace?.testMoney?.payees.filter((item) => !directory.payees.some((known) => known.stellarAddress === item.address)) ?? [];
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
      {practice.length > 0 && (
        <div className="practice-payees">
          <p>Nobody to pay yet? Use a practice payee that can already receive your test money.</p>
          {practice.map((item) => (
            <button key={item.address} type="button" className="btn btn-secondary btn-tiny" aria-pressed={address === item.address}
              onClick={() => { setName(item.name); setAddress(item.address); }}>{item.name}</button>
          ))}
        </div>
      )}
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
  const held = asBigInt(budget.reservedAmount);
  const left = asBigInt(budget.limitAmount) - asBigInt(budget.spentAmount) - held;

  return (
    <SignedForm
      title={`Remove ${budget.name}?`}
      intro="Nothing more can be paid from this budget, and this cannot be undone. Payments it already made stay in your history."
      submitLabel="Remove and sign"
      danger
      ready={held === 0n}
      done={`${budget.name} was removed.${left > 0n ? ` ${money(left)} is unallocated again.` : ""}`}
      onClose={onClose}
      onDone={onDone}
      build={() => ({ type: "remove_budget", allocationId: budget.id })}
    >
      {held > 0n ? (
        <p className="responsive-note" role="status">This budget is holding {money(held)} for a payment. Finish or refuse that payment first.</p>
      ) : left > 0n && (
        <p className="responsive-note" role="status">The {money(left)} it still has becomes unallocated. Your other budgets do not change.</p>
      )}
    </SignedForm>
  );
}
