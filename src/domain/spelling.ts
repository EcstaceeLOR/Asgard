import { blocker, findAmounts, findBudgets, findRecipients, GENERIC_BUDGET_WORDS, split, type Directory } from "./instruction.js";

interface Correction {
  written: string;
  replacement: string;
  /** The full name, as shown in the question. */
  meant: string;
}

const YES = /^(?:yes|y|yeah|yep|yup|correct|right|ok|okay|sure|exactly|confirm)\b[\s,.!]*(?:please|that'?s right|correct|i did|go ahead)?[\s.!]*$/i;
const NO = /^(?:no|nope|nah|n)\b/i;

/** Counts single-letter slips, including two letters typed in the wrong order. */
function slips(a: string, b: string): number {
  const rows = Array.from({ length: a.length + 1 }, (_row, i) => Array.from({ length: b.length + 1 }, (_cell, j) => i === 0 ? j : j === 0 ? i : 0));
  const at = (i: number, j: number) => rows[i]?.[j] ?? 0;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      let best = Math.min(at(i - 1, j) + 1, at(i, j - 1) + 1, at(i - 1, j - 1) + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) best = Math.min(best, at(i - 2, j - 2) + 1);
      const row = rows[i];
      if (row) row[j] = best;
    }
  }
  return at(a.length, b.length);
}

function words(text: string): Array<{ start: number; end: number }> {
  return [...text.matchAll(/[a-z0-9']+/gi)].map((match) => ({ start: match.index, end: match.index + match[0].length }));
}

function payeeCorrections(text: string, directory: Directory): Correction[] {
  const spans = words(text);
  const found: Correction[] = [];
  for (const { name } of directory.recipients) {
    const target = name.toLowerCase().replace(/[^a-z0-9]/g, "");
    const size = name.split(/\s+/).length;
    const allowed = target.length >= 8 ? 2 : target.length >= 5 ? 1 : 0;
    for (const count of new Set([size, 1])) {
      for (let i = 0; i + count <= spans.length; i += 1) {
        const written = text.slice(spans[i]?.start, spans[i + count - 1]?.end);
        const plain = written.toLowerCase().replace(/[^a-z0-9]/g, "");
        const distance = Math.abs(plain.length - target.length) > allowed ? Infinity : slips(plain, target);
        if (distance > 0 && distance <= allowed) found.push({ written, replacement: name, meant: name });
      }
    }
  }
  if (found.length > 0 || findRecipients(text, directory).length >= Math.max(1, findAmounts(text, directory).length)) return found;
  // Only part of the name, such as "pay pixel 5 USDC", when a payment still has nobody to go to.
  for (const { name } of directory.recipients) {
    const [first = "", ...rest] = name.split(/\s+/);
    const alone = directory.recipients.filter((item) => item.name.toLowerCase().startsWith(`${first.toLowerCase()} `)).length === 1;
    const match = rest.length > 0 && alone ? text.match(new RegExp(String.raw`\b(?:pay|send|give|to)\s+(${first})\b(?!\s+${rest[0]})`, "i")) : null;
    if (match?.[1]) found.push({ written: match[1], replacement: name, meant: name });
  }
  return found;
}

/** Misspelt budgets matter even when nothing else is missing: Asgard would otherwise choose a budget itself. */
function budgetCorrections(text: string, directory: Directory): Correction[] {
  const found: Correction[] = [];
  for (const part of split(text, directory)) {
    if (findBudgets(part, directory).length > 0) continue;
    for (const { start, end } of words(part)) {
      const written = part.slice(start, end);
      for (const budget of directory.budgets) {
        for (const word of budget.name.split(/\s+/)) {
          if (word.length < 4 || GENERIC_BUDGET_WORDS.has(word.toLowerCase()) || slips(written.toLowerCase(), word.toLowerCase()) !== 1) continue;
          // Short names have many near neighbours, such as "meta" and "Beta".
          if (word.length < 5 && written[0]?.toLowerCase() !== word[0]?.toLowerCase()) continue;
          found.push({ written, replacement: word, meant: budget.name });
        }
      }
    }
  }
  return found;
}

function apply(text: string, corrections: readonly Correction[], mark = ""): string {
  return corrections.reduce((current, item) => current.replace(
    new RegExp(String.raw`(?<!\w)${item.written.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?!\w)`, "g"), item.replacement + mark), text);
}

function unique(corrections: readonly Correction[]): Correction[] {
  return corrections.filter((item, index) => corrections.findIndex((other) => other.written === item.written && other.meant === item.meant) === index);
}

export interface InstructionPart {
  /** As the person wrote it, so a misspelt name is still asked about. */
  text: string;
  recipientId: string;
  recipient: string;
  misspelt: boolean;
}

/**
 * Splits an instruction into payments that do not depend on each other, or returns null. Each must
 * have its own payee and amount, and its own budget unless none is named anywhere.
 */
export function independentParts(text: string, directory: Directory): InstructionPart[] | null {
  if (blocker(text, directory)) return null;
  const payees = unique(payeeCorrections(text, directory));
  const corrections = [...payees, ...unique(budgetCorrections(apply(text, payees), directory))];
  if (new Set(corrections.map((item) => item.written.toLowerCase())).size !== corrections.length) return null;
  // The mark shows which names were corrected. It is a character nobody types, and is removed below.
  const mark = "\uE000";
  const marked = apply(text, corrections, mark);
  const budgetsNamed = findBudgets(marked, directory).length > 0;
  const parts: InstructionPart[] = [];
  for (const part of split(marked, directory)) {
    const [recipient, ...others] = findRecipients(part, directory);
    if (!recipient || others.length > 0 || findAmounts(part, directory).length !== 1) return null;
    if (budgetsNamed && findBudgets(part, directory).length !== 1) return null;
    if (parts.some((item) => item.recipientId === recipient.id)) return null;
    const original = corrections.reduce((current, item) => current.replaceAll(item.replacement + mark, item.written), part);
    parts.push({ text: original, recipientId: recipient.id, recipient: recipient.name, misspelt: part.includes(mark) });
  }
  return parts.length > 1 ? parts : null;
}

export type SpellingCheck =
  | { kind: "messages"; messages: string[] }
  | { kind: "question"; question: string; restart: boolean };

/**
 * Finds names that are nearly right and asks before using them. A payee or budget is never
 * corrected without the person saying yes, because a wrong guess would send money astray.
 */
export function checkSpelling(messages: readonly string[], directory: Directory): SpellingCheck {
  const settled: string[] = [];
  const queue = [...messages];
  while (queue.length > 0) {
    const text = queue.shift() ?? "";
    const payees = unique(payeeCorrections(text, directory));
    const corrections = [...payees, ...unique(budgetCorrections(apply(text, payees), directory))];
    if (corrections.length === 0) {
      settled.push(text);
      continue;
    }
    const spelled = new Map<string, string[]>();
    for (const item of corrections) spelled.set(item.written.toLowerCase(), [...spelled.get(item.written.toLowerCase()) ?? [], item.meant]);
    const unclear = [...spelled].find(([, meanings]) => meanings.length > 1);
    if (unclear) {
      return { kind: "question", restart: true, question: `I'm not sure what "${unclear[0]}" means: ${unclear[1].join(" or ")}? Please send the whole instruction again.` };
    }
    const meant = [...new Set(corrections.map((item) => item.meant))];
    const question = `Did you mean ${meant.length < 2 ? meant.join("") : `${meant.slice(0, -1).join(", ")} and ${meant.at(-1)}`}? Reply "yes" to continue.`;
    const reply = queue.shift()?.trim();
    if (reply === undefined) return { kind: "question", restart: false, question };
    if (NO.test(reply)) return { kind: "question", restart: true, question: "OK, I won't make that payment. Please send it again with the full names." };
    const named = [...findRecipients(reply, directory), ...findBudgets(reply, directory)].map((item) => item.name);
    const amounts = findAmounts(reply, directory).length;
    if (amounts > 0 && amounts >= findAmounts(text, directory).length) {
      // The whole instruction was sent again, so it replaces the misspelt one.
      queue.unshift(reply);
    } else if (YES.test(reply) || (amounts === 0 && meant.every((name) => named.includes(name)))) {
      settled.push(apply(text, corrections));
    } else if (queue.length === 0) {
      return { kind: "question", restart: false, question };
    } else {
      queue.unshift(text);
    }
  }
  return { kind: "messages", messages: settled };
}
