/** One detail of a History line. The page writes money and times in the visitor's own format. */
export interface HistoryDetail {
  label: string;
  value: string;
  kind: "text" | "money" | "time";
}

/** The words the rest of Asgard uses for what the server and the contract call by other names. */
const WORDS: Array<[RegExp, string]> = [
  [/settlement/gi, "payment"],
  [/allocation/gi, "budget"],
  [/recipient/gi, "payee"],
  [/reservation/gi, "hold"],
  [/(?:agent )?mandate/gi, "agent limit"],
  [/protected reserve floor/gi, "backup amount"],
  [/soroban/gi, "contract"],
  [/^transaction$/i, "payment transaction"],
];

const READERS: Record<string, string> = { model: "AI", built_in: "built-in rules" };
const HIDDEN = /hash|ref$|id$|key$|url|address|version|ledger|^scope$/i;
const MONEY = /amount|limit$|payment$|spent$|floor$|^previous$/i;
const IDENTIFIER = /^(?:[0-9a-f-]{32,}|[CG][A-Z2-7]{55})$/i;

export function historyWords(value: string): string {
  const spaced = value
    .replace(/([a-z])([A-Z])/g, (_, before: string, after: string) => `${before} ${after.toLowerCase()}`)
    .replace(/[._-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const text = WORDS.reduce((words, [from, to]) => words.replace(from, to), spaced);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function detail(key: string, value: unknown): HistoryDetail[] {
  if (typeof value === "boolean") {
    if (key === "active") return [{ label: "", value: value ? "Active" : "Stopped", kind: "text" }];
    if (!["approved", "allowed", "enabled"].includes(key)) return [];
    return [{ label: "", value: value ? "Allowed" : "Not allowed", kind: "text" }];
  }
  if (typeof value !== "string" && typeof value !== "number") return [];
  const text = String(value).trim();
  if (!text || HIDDEN.test(key) || IDENTIFIER.test(text)) return [];
  const label = historyWords(key);
  if (MONEY.test(key) && /^\d+$/.test(text)) return [{ label, value: text, kind: "money" }];
  if (/^\d{4}-\d\d-\d\dT/.test(text)) return [{ label, value: text, kind: "time" }];
  // The contract keeps times as seconds.
  if (/_at$/.test(key) && /^\d{10}$/.test(text)) return [{ label, value: new Date(Number(text) * 1000).toISOString(), kind: "time" }];
  if (key === "reader") return [{ label: "Read by", value: READERS[text] ?? text, kind: "text" }];
  if (key === "name" && /^[a-z0-9_]+$/.test(text)) {
    return [{ label: "", value: text.replaceAll("_", " ").replace(/\b[a-z]/g, (letter) => letter.toUpperCase()), kind: "text" }];
  }
  if (key === "name" || key === "reason") return [{ label: "", value: text, kind: "text" }];
  return [{ label, value: /^[a-z0-9]+(?:_[a-z0-9]+)+$/.test(text) ? historyWords(text).toLowerCase() : text, kind: "text" }];
}

/** What changed, without identifiers or nested data. */
export function historyDetails(payload: unknown): HistoryDetail[] {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return [];
  return Object.entries(payload).flatMap(([key, value]) => detail(key, value)).slice(0, 4);
}
