/**
 * Turns a written instruction into payment details, or a question.
 *
 * Everything here is pure and deterministic. It is used on its own when no AI provider is
 * configured, and to check the answer when one is: a detail that cannot be found in the
 * person's own words is treated as missing, never filled in.
 */

import { hasUnclearNumber } from "./wording.js";

export interface Directory {
  assetCode: string;
  assetDecimals: number;
  recipients: Array<{ id: string; name: string }>;
  categories: Array<{ key: string; name: string }>;
  budgets: Array<{ id: string; name: string }>;
}

export interface PaymentDraft {
  recipientId: string;
  amount: bigint;
  categoryKey: string;
  budgetId: string | null;
  purpose: string;
}

export type InstructionReading =
  | { kind: "payments"; payments: PaymentDraft[] }
  /**
   * `restart` means the answer must be a complete new instruction, not just the missing detail.
   * `about` names the payee when one of several payments is unclear. The answer is then sent as
   * "Pixel Hub: Project Alpha", so it can only complete that payment.
   */
  | { kind: "question"; question: string; restart: boolean; about?: string };

/** What an AI provider is allowed to say about one payment. Names only, never IDs. */
export interface ModelPayment {
  recipient: string | null;
  amount: string | null;
  category: string | null;
  budget: string | null;
  text: string | null;
}

export const MAX_PAYMENTS = 5;

const CATEGORY_WORDS: Record<string, readonly string[]> = {
  development: ["development", "develop", "developer", "coding", "code", "engineering", "website", "frontend", "backend", "app", "bug", "bugs", "bugfix", "bugfixes"],
  design: ["design", "designs", "designer", "logo", "branding", "brand", "mockup", "mockups", "illustration", "research", "ui", "ux", "graphic", "graphics"],
  operations: ["operations", "hosting", "cloud", "server", "servers", "subscription", "software", "tools", "infrastructure"],
  payroll: ["salary", "salaries", "wages", "wage", "payroll", "benefits"],
};
/** Words shared by many budget names, so they cannot identify one on their own. */
export const GENERIC_BUDGET_WORDS = new Set(["project", "budget", "reserve", "fund", "team", "the"]);
const NUMBER = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?`;

function normalize(value: string): string {
  return ` ${value.toLowerCase().replace(/[^a-z0-9.]+/g, " ").replace(/\.(?!\d)/g, " ").replace(/\s+/g, " ").trim()} `;
}

function has(text: string, phrase: string): boolean {
  return normalize(text).includes(normalize(phrase));
}

function toBaseUnits(value: string, decimals: number): bigint | null {
  const [whole = "0", fraction = ""] = value.replace(/,/g, "").split(".");
  if (fraction.length > decimals) return null;
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(fraction.padEnd(decimals, "0") || "0");
}

function list(names: readonly string[]): string {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`;
}

/** Amounts marked with the currency win; a bare number counts only when nothing is marked. */
export function findAmounts(text: string, directory: Directory): bigint[] {
  const code = directory.assetCode.toLowerCase();
  const marked = [...text.matchAll(new RegExp(String.raw`\$\s?(${NUMBER})|(?<![\w.])(${NUMBER})\s*(?:${code}|usd|dollars?)\b`, "gi"))]
    .map((match) => match[1] ?? match[2] ?? "");
  const bare = [...text.matchAll(new RegExp(String.raw`(?<![\w.,])(${NUMBER})(?![\w%]|[.,]\d)`, "g"))].map((match) => match[1] ?? "");
  const amounts = (marked.length > 0 ? marked : bare)
    .map((value) => toBaseUnits(value, directory.assetDecimals))
    .filter((value): value is bigint => value !== null && value > 0n);
  return [...new Set(amounts)];
}

export function findRecipients(text: string, directory: Directory): Directory["recipients"] {
  return directory.recipients.filter((item) => has(text, item.name));
}

export function findBudgets(text: string, directory: Directory): Directory["budgets"] {
  const exact = directory.budgets.filter((item) => has(text, item.name));
  if (exact.length > 0) return exact;
  return directory.budgets.filter((item) => item.name.split(/\s+/)
    .some((word) => !GENERIC_BUDGET_WORDS.has(word.toLowerCase()) && has(text, word)));
}

function findCategories(text: string, directory: Directory): Directory["categories"] {
  return directory.categories.filter((item) => (
    [item.key, item.name, ...(CATEGORY_WORDS[item.key] ?? [])].some((word) => has(text, word))
  ));
}

/** Reasons to stop before looking for details at all. */
export function blocker(text: string, directory: Directory): InstructionReading | null {
  const ask = (question: string): InstructionReading => ({ kind: "question", question, restart: true });
  const foreign = text.match(/€|£|₦|\b(eur|euros?|gbp|pounds?|ngn|naira|xlm|btc|eth)\b/i);
  if (foreign) return ask(`Asgard pays in ${directory.assetCode}. How much should I pay in ${directory.assetCode}?`);
  if (/\b(not|don'?t|do not|never|except|unless|if|every|each|monthly|weekly|tomorrow|later)\b/i.test(text)) {
    return ask("I can only make a payment now, with no conditions or repeats. Please say who to pay, how much and what for.");
  }
  if (hasUnclearNumber(text, directory.assetCode)) {
    return ask(`I'm not sure of the amount. Please give the whole instruction with the amount in digits, such as 250 ${directory.assetCode}.`);
  }
  if (/-\s?\d/.test(text)) return ask("The amount must be more than zero. How much should I pay?");
  const project = text.match(/\b[Pp]roject\s+([A-Z][\w-]*)/);
  if (project?.[1] && !directory.budgets.some((item) => has(item.name, project[1] ?? ""))) {
    return ask(`I don't know a budget called Project ${project[1]}. The budgets are ${list(directory.budgets.map((item) => item.name))}.`);
  }
  return null;
}

interface Answer {
  recipientId: string;
  text: string;
}

/** Separates answers about one payee, such as "Pixel Hub: Project Alpha", from the instruction. */
export function splitAnswers(messages: readonly string[], directory: Directory): { instruction: string[]; answers: Answer[] } {
  const instruction = messages.slice(0, 1);
  const answers: Answer[] = [];
  for (const message of messages.slice(1)) {
    const recipient = directory.recipients.find((item) => message.toLowerCase().startsWith(`${item.name.toLowerCase()}: `));
    if (!recipient) {
      instruction.push(message);
      continue;
    }
    const text = message.slice(recipient.name.length + 2).trim();
    // Someone may send everything again instead of answering. That replaces what came before.
    const before = findRecipients(instruction.join("\n"), directory);
    const now = findRecipients(text, directory);
    if (now.length > 1 && before.every((item) => now.includes(item)) && findAmounts(text, directory).length > 0) {
      instruction.splice(0, instruction.length, text);
      answers.length = 0;
    } else {
      answers.push({ recipientId: recipient.id, text });
    }
  }
  return { instruction, answers };
}

/** The latest answer that settles one detail. An answer that is itself unclear settles nothing. */
function answered<T>(recipientId: string, answers: readonly Answer[], find: (text: string) => T[]): T | undefined {
  for (const answer of [...answers].reverse()) {
    const found = answer.recipientId === recipientId ? find(answer.text) : [];
    if (found.length === 1) return found[0];
  }
  return undefined;
}

/** The allocation engine reads the budget from the purpose, so it must name this budget and no other. */
function purposeFor(words: string, recipient: string, category: string, budget: { id: string; name: string } | null, directory: Directory): string {
  const purpose = words.trim().replace(/\s+/g, " ").slice(0, 400);
  if (!budget) return purpose;
  if (findBudgets(purpose, directory).some((item) => item.id !== budget.id)) return `Pay ${recipient} for ${category} (${budget.name})`;
  return has(purpose, budget.name) ? purpose : `${purpose} (${budget.name})`;
}

function draft(text: string, directory: Directory, answers: readonly Answer[] = []): PaymentDraft | { question: string; about?: string } {
  const recipients = findRecipients(text, directory);
  const recipient = recipients[0];
  if (!recipient) return { question: `Who should I pay? Approved payees are ${list(directory.recipients.map((item) => item.name))}.` };
  if (recipients.length > 1) return { question: `Should I pay ${list(recipients.map((item) => item.name))}? Please name one payee per payment.` };

  const about = recipient.name;
  const givenAmount = answered(recipient.id, answers, (item) => findAmounts(item, directory));
  const amounts = givenAmount === undefined ? findAmounts(text, directory) : [givenAmount];
  const amount = amounts[0];
  if (amount === undefined) return { about, question: `How much should I pay ${recipient.name}, in ${directory.assetCode}?` };
  if (amounts.length > 1) return { about, question: `I found more than one amount for ${recipient.name}. Which one should I pay?` };

  const givenBudget = answered(recipient.id, answers, (item) => findBudgets(item, directory));
  const budgets = givenBudget ? [givenBudget] : findBudgets(text, directory);
  if (budgets.length > 1) return { about, question: `Which budget is this for: ${list(budgets.map((item) => item.name))}?` };

  const givenCategory = answered(recipient.id, answers, (item) => findCategories(item, directory));
  const categories = givenCategory ? [givenCategory] : findCategories(text, directory);
  const category = categories[0];
  if (!category || categories.length > 1) {
    const choices = categories.length > 1 ? categories : directory.categories;
    return { about, question: `What kind of expense is this: ${list(choices.map((item) => item.name))}?` };
  }

  const budget = budgets[0] ?? null;
  return {
    recipientId: recipient.id,
    amount,
    categoryKey: category.key,
    budgetId: budget?.id ?? null,
    purpose: purposeFor(text, recipient.name, category.name, budget, directory),
  };
}

/** Splits "pay A 5 for X and B 3 for Y" so that every part names its own payee. */
export function split(text: string, directory: Directory): string[] {
  const parts: string[] = [];
  for (const piece of text.split(/\s*(?:;|\n|,\s*(?:and\s+)?(?!\d{3})|\band\b)\s*/i).filter((item) => item.trim())) {
    if (parts.length === 0 || findRecipients(piece, directory).length > 0) parts.push(piece.trim());
    else parts[parts.length - 1] += ` and ${piece.trim()}`;
  }
  // Leading words with no payee, such as "Please", belong to the first payment.
  const [first, second] = parts;
  if (parts.length > 1 && first !== undefined && second !== undefined && findRecipients(first, directory).length === 0) {
    parts.splice(0, 2, `${first} ${second}`);
  }
  return parts;
}

function collect(parts: readonly string[], directory: Directory, answers: readonly Answer[] = []): InstructionReading {
  if (parts.length > MAX_PAYMENTS) {
    return { kind: "question", question: `Please send at most ${MAX_PAYMENTS} payments at a time.`, restart: true };
  }
  const payments: PaymentDraft[] = [];
  for (const part of parts) {
    const result = draft(part, directory, answers);
    if ("question" in result) {
      const { about } = result;
      // An answer about a payee can complete a payment only if that payee is paid once.
      if (parts.length > 1 && about && parts.filter((item) => has(item, about)).length === 1) {
        return { kind: "question", question: `About the payment to ${about}: ${result.question}`, restart: false, about };
      }
      return parts.length === 1
        ? { kind: "question", question: result.question, restart: false }
        : { kind: "question", question: `About "${part}": ${result.question} Please send the whole instruction again.`, restart: true };
    }
    payments.push(result);
  }
  return { kind: "payments", payments };
}

export function readInstruction(messages: readonly string[], directory: Directory): InstructionReading {
  const text = messages.map((item) => item.trim()).filter(Boolean).join("\n");
  if (!text) return { kind: "question", question: "What should I pay?", restart: true };
  const blocked = blocker(text, directory);
  if (blocked) return blocked;
  const { instruction, answers } = splitAnswers(messages, directory);
  // Other follow-up messages complete the first one, so together they describe one payment.
  return collect(instruction.length > 1 ? [instruction.join(". ")] : split(instruction.join(""), directory), directory, answers);
}

/** The part of the message about one payment: the provider's quote if it is exact, or Asgard's own split. */
function ownWords(text: string, payment: ModelPayment, directory: Directory): string {
  const quote = payment.text?.trim() ?? "";
  if (quote && has(text, quote)) return quote;
  const parts = split(text, directory).filter((item) => has(item, payment.recipient ?? ""));
  return parts.length === 1 && parts[0] !== undefined && findRecipients(parts[0], directory).length === 1 ? parts[0] : "";
}

/**
 * Budgets named inside one payment's own words, after its payee. "For Beta, pay A 3 and B 2" does
 * not count, because a budget named before the payee may be meant for every payment.
 */
function budgetsWithinPayment(text: string, payment: ModelPayment, directory: Directory): Directory["budgets"] {
  const words = ownWords(text, payment, directory);
  const start = words.toLowerCase().indexOf((payment.recipient ?? "").toLowerCase());
  if (!words || !payment.recipient || start < 0) return [];
  return findBudgets(words.slice(start), directory);
}

/**
 * Accepts an AI provider's reading only where the person's own words support it. The payee and
 * amount must appear in the message; the category may be inferred, but only from the known list.
 */
export function checkModelReading(
  messages: readonly string[],
  payments: readonly ModelPayment[],
  directory: Directory,
): InstructionReading {
  const blocked = blocker(messages.join(". "), directory);
  if (blocked) return blocked;
  const { instruction, answers } = splitAnswers(messages, directory);
  const text = instruction.join(". ");
  if (payments.length === 0 || payments.length > MAX_PAYMENTS) return readInstruction(messages, directory);
  const ask = (question: string, about?: string): InstructionReading => {
    if (payments.length === 1) return { kind: "question", question, restart: false };
    // An answer about a payee can complete a payment only if that payee is paid once.
    if (about && payments.filter((item) => normalize(item.recipient ?? "") === normalize(about)).length === 1) {
      return { kind: "question", question, restart: false, about };
    }
    return { kind: "question", question: `${question} Please send the whole instruction again.`, restart: true };
  };

  const amountsInText = findAmounts(text, directory);
  // One amount for several payees could mean a total or a sum each, which only the person knows.
  if (payments.length > 1 && answers.length === 0 && amountsInText.length < new Set(payments.map((item) => item.amount)).size) {
    return ask("Please give each payee their own amount.");
  }
  const drafts: PaymentDraft[] = [];
  for (const payment of payments) {
    const recipient = directory.recipients.find((item) => normalize(item.name) === normalize(payment.recipient ?? ""));
    if (!recipient || !has(text, recipient.name)) {
      return ask(`${payments.length > 1 && payment.amount ? `Who should get the ${payment.amount} ${directory.assetCode}?` : "Who should I pay?"} Approved payees are ${list(directory.recipients.map((item) => item.name))}.`);
    }
    const givenAmount = answered(recipient.id, answers, (item) => findAmounts(item, directory));
    const amount = givenAmount ?? (/^\d+(\.\d+)?$/.test(payment.amount ?? "") ? toBaseUnits(payment.amount ?? "", directory.assetDecimals) : null);
    if (amount === null || (givenAmount === undefined && !amountsInText.includes(amount))) {
      return ask(`How much should I pay ${recipient.name}, in ${directory.assetCode}?`, recipient.name);
    }
    if (payments.length === 1 && amountsInText.length > 1) {
      return ask(`I found more than one amount for ${recipient.name}. Which one should I pay?`);
    }
    const category = answered(recipient.id, answers, (item) => findCategories(item, directory))
      ?? directory.categories.find((item) => item.key === payment.category || normalize(item.name) === normalize(payment.category ?? ""));
    if (!category) {
      return ask(`What kind of expense is ${payments.length > 1 ? `the payment to ${recipient.name}` : "this"}: ${list(directory.categories.map((item) => item.name))}?`, recipient.name);
    }

    const claimed = payments.filter((item) => item !== payment).flatMap((item) => budgetsWithinPayment(text, item, directory));
    const mentioned = findBudgets(text, directory);
    const unclaimed = mentioned.filter((item) => !claimed.some((other) => other.id === item.id));
    const named = directory.budgets.find((item) => normalize(item.name) === normalize(payment.budget ?? "")) ?? null;
    const suggested = named && mentioned.some((item) => item.id === named.id) ? named : null;
    // The person's own words come first. The provider can leave a budget out, or attach the wrong one.
    const own = payments.length > 1 ? budgetsWithinPayment(text, payment, directory) : mentioned;
    const agreed = own.length === 0 || (payments.length === 1 && own.length > 1) ? suggested : own.length === 1 && (!suggested || suggested.id === own[0]?.id) ? own[0] ?? null : null;
    const budget = answered(recipient.id, answers, (item) => findBudgets(item, directory)) ?? agreed;
    if (!budget && (unclaimed.length > 0 || own.length > 0)) {
      return ask(`Which budget is the payment to ${recipient.name} for: ${list(mentioned.map((item) => item.name))}?`, recipient.name);
    }
    drafts.push({
      recipientId: recipient.id,
      amount,
      categoryKey: category.key,
      budgetId: budget?.id ?? null,
      purpose: purposeFor(ownWords(text, payment, directory) || text, recipient.name, category.name, budget, directory),
    });
  }
  return { kind: "payments", payments: drafts };
}
