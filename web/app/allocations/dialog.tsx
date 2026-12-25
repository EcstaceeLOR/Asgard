"use client";

import { CircleAlert, Loader2, X } from "lucide-react";
import { FormEvent, ReactNode, useEffect, useRef, useState } from "react";
import { ManagerAction, getErrorMessage } from "../../lib/api";
import { useWorkspace } from "../../lib/workspace";

export interface Done { message: string; transactionHash: string }

/** A form in a pop-up whose changes the financial manager signs with their wallet. */
export function SignedForm({ title, intro, submitLabel, ready = true, build, done, onClose, onDone, children, extra }: {
  title: string;
  intro: string;
  submitLabel: string;
  ready?: boolean;
  /** Reads the form. Anything it throws is shown to the user. */
  build: () => ManagerAction;
  done: string;
  onClose: () => void;
  onDone: (done: Done) => void;
  children: ReactNode;
  /** A second action, such as removing. */
  extra?: { label: string; build: () => ManagerAction; done: string };
}) {
  const { signManagerAction } = useWorkspace();
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  async function sign(action: () => ManagerAction, message: string) {
    setBusy(true);
    setError(null);
    try {
      const { transactionHash } = await signManagerAction(action());
      onDone({ message, transactionHash });
    } catch (reason) {
      setError(getErrorMessage(reason, "Nothing was changed. Please try again."));
      setBusy(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void sign(build, done);
  }

  return (
    <dialog ref={dialog} className="modal-card signed-form" aria-label={title} onClose={onClose} onCancel={(event) => { if (busy) event.preventDefault(); }}>
      <button type="button" className="modal-close" onClick={onClose} disabled={busy} aria-label="Close"><X size={18} /></button>
      <h2>{title}</h2>
      <p className="modal-description">{intro}</p>
      <form onSubmit={submit}>
        {children}
        {error && <div className="inline-error" role="alert"><CircleAlert size={16} aria-hidden="true" /><span>{error}</span></div>}
        <div className="modal-actions">
          {extra && <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void sign(extra.build, extra.done)}>{extra.label}</button>}
          <button type="submit" className="btn btn-primary" disabled={busy || !ready}>
            {busy && <Loader2 size={16} className="spin" aria-hidden="true" />}{busy ? "Waiting for your wallet…" : submitLabel}
          </button>
        </div>
      </form>
    </dialog>
  );
}

/** Choices that can be switched on and off. */
export function Choices({ label, hint, options, chosen, onChange }: {
  label: string;
  hint?: string;
  options: Array<{ value: string; label: string }>;
  chosen: string[];
  onChange: (chosen: string[]) => void;
}) {
  return (
    <fieldset className="choices">
      <legend>{label}</legend>
      {hint && <p className="responsive-note">{hint}</p>}
      <div>
        {options.map((option) => (
          <label key={option.value}>
            <input type="checkbox" checked={chosen.includes(option.value)}
              onChange={(event) => onChange(event.target.checked ? [...chosen, option.value] : chosen.filter((item) => item !== option.value))} />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
