import type { Directory } from "./instruction.js";

const UNITS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
const TEENS = ["ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

const unit = `(?:${UNITS.join("|")})`;
const small = String.raw`(?:(?:${TENS.join("|")})(?:[\s-]+${unit})?|${TEENS.join("|")}|${unit})`;
const upToHundreds = String.raw`(?:(?:${unit}|a)\s+hundred(?:\s+(?:and\s+)?${small})?|${small})`;
const wholeNumber = String.raw`(?:(?:${upToHundreds}|a)\s+thousand(?:\s+(?:and\s+)?${upToHundreds})?|${upToHundreds})`;
const anyNumberWord = `(?:${[...UNITS, ...TEENS, ...TENS, "zero", "hundred", "thousand", "million", "point"].join("|")})`;
const currency = (code: string) => String.raw`(?:${code}|usd|dollars?)\b`;

function valueOf(words: string): number {
  let total = 0;
  let current = 0;
  for (const word of words.toLowerCase().split(/[\s-]+/)) {
    if (word === "hundred") current *= 100;
    else if (word === "thousand") { total += current * 1000; current = 0; }
    else if (word === "a") current = 1;
    else if (UNITS.includes(word)) current += UNITS.indexOf(word) + 1;
    else if (TEENS.includes(word)) current += TEENS.indexOf(word) + 10;
    else if (TENS.includes(word)) current += (TENS.indexOf(word) + 2) * 10;
  }
  return total + current;
}

/**
 * Writes amounts in words and loosely spaced names the way the rest of Asgard reads them: "two hundred and fifty
 * US DC" becomes "250 USDC". Anything it cannot convert completely is left as it was, and
 * `hasUnclearNumber` then stops the instruction, so part of a number is never paid as the whole.
 */
export function normalizeWording(text: string, directory: Directory): string {
  const code = directory.assetCode;
  let written = code === "USDC" ? text.replace(/\bu\.?\s?s\.?\s?d\.?\s?(?:c|coins?)\b/gi, "USDC") : text;
  written = written
    .replace(/(\d)\s+point\s+(\d+)\b/gi, "$1.$2")
    .replace(new RegExp(String.raw`(?<!\b${anyNumberWord}[\s-]+(?:and\s+)?)(?<!\d\s+)\b(${wholeNumber})((?:\s+point(?:\s+${unit})+)?)(?=\s+${currency(code)})`, "gi"),
      (_match, whole: string, fraction: string) => {
        const digits = fraction.trim().split(/\s+/).slice(1).map((word) => UNITS.indexOf(word.toLowerCase()) + 1).join("");
        return `${valueOf(whole)}${digits ? `.${digits}` : ""}`;
      })
    .replace(new RegExp(String.raw`(?<![\d.,]|\d\s+)(\d+(?:\.\d+)?)\s+(hundred|thousand|million)(?=\s+${currency(code)})`, "gi"),
      (match, digits: string, scale: string) => {
        const value = Number(digits) * { hundred: 100, thousand: 1_000, million: 1_000_000 }[scale.toLowerCase() as "hundred"];
        return Number.isSafeInteger(value) ? String(value) : match;
      });
  // People often join or split the words of a name, such as "Pixelhub".
  for (const { name } of directory.recipients) {
    const pattern = name.split(/\s+/).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(String.raw`[\s-]*`);
    written = written.replace(new RegExp(String.raw`(?<!\w)${pattern}(?!\w)`, "gi"), name);
  }
  return written;
}

/** True when number words sit against digits or the currency, so the full amount is uncertain. */
export function hasUnclearNumber(text: string, code: string): boolean {
  return new RegExp(String.raw`\b${anyNumberWord}[\s-]+(?:and\s+)?(?:\d|${currency(code)})|\d\s+${anyNumberWord}\b`, "i").test(text);
}
