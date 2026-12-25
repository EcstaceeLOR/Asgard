import test from "node:test";
import assert from "node:assert/strict";
import { checkModelReading, readInstruction, type Directory, type InstructionReading, type ModelPayment } from "../src/domain/instruction.js";
import { normalizeWording } from "../src/domain/wording.js";
import { InstructionReader } from "../src/services/ai-reader.js";

const directory: Directory = {
  assetCode: "USDC",
  assetDecimals: 7,
  recipients: [{ id: "dev", name: "Dev Freelance" }, { id: "pixel", name: "Pixel Hub" }, { id: "cloud", name: "Cloud Stack" }],
  categories: [
    { key: "development", name: "Development" }, { key: "design", name: "Design & Product" },
    { key: "operations", name: "Project Operations" }, { key: "payroll", name: "Payroll & Benefits" },
  ],
  budgets: [{ id: "alpha", name: "Project Alpha" }, { id: "beta", name: "Project Beta" }, { id: "payroll", name: "Payroll Reserve" }],
};
const unit = 10_000_000n;

const show = (value: unknown) => JSON.stringify(value, (_key, item: unknown) => typeof item === "bigint" ? item.toString() : item);

function payments(reading: InstructionReading) {
  assert.equal(reading.kind, "payments", show(reading));
  return reading.kind === "payments" ? reading.payments : [];
}
function question(reading: InstructionReading): string {
  assert.equal(reading.kind, "question", show(reading));
  return reading.kind === "question" ? reading.question : "";
}

test("a complete instruction becomes one payment", () => {
  const [payment, ...rest] = payments(readInstruction(["Pay Dev Freelance 1,250.50 USDC for the Alpha website"], directory));
  assert.equal(rest.length, 0);
  assert.equal(payment?.recipientId, "dev");
  assert.equal(payment?.amount, 12_505_000_000n);
  assert.equal(payment?.categoryKey, "development");
  assert.equal(payment?.budgetId, "alpha");
  assert.match(payment?.purpose ?? "", /Project Alpha/);
});

test("several payments in one instruction are kept apart", () => {
  const result = payments(readInstruction(["Pay Dev Freelance 5 USDC for the website and Pixel Hub $3 for logo design, and Cloud Stack 2 USDC for hosting"], directory));
  assert.deepEqual(result.map((item) => [item.recipientId, item.amount / unit, item.categoryKey, item.budgetId]), [
    ["dev", 5n, "development", null], ["pixel", 3n, "design", null], ["cloud", 2n, "operations", null],
  ]);
});

test("missing or doubtful details become a question, and an answer completes the payment", () => {
  assert.match(question(readInstruction(["Pay 5 USDC for the website"], directory)), /Who should I pay/);
  assert.match(question(readInstruction(["Pay Dev Freelance for the website"], directory)), /How much/);
  assert.match(question(readInstruction(["Pay Dev Freelance 5 USDC"], directory)), /What kind of expense/);
  assert.match(question(readInstruction(["Pay Dev Freelance 5 USDC or 6 USDC for code"], directory)), /more than one amount/);
  assert.match(question(readInstruction(["Pay Dev Freelance 5 USDC for the Project Gamma website"], directory)), /Project Gamma/);
  assert.match(question(readInstruction(["Pay Dev Freelance 5 euros for code"], directory)), /in USDC/);
  assert.match(question(readInstruction(["Do not pay Dev Freelance 5 USDC for code"], directory)), /no conditions/);
  assert.match(question(readInstruction(["Pay Dev Freelance -5 USDC for code"], directory)), /more than zero/);
  const [answered] = payments(readInstruction(["Pay Dev Freelance for the Beta website", "7"], directory));
  assert.deepEqual([answered?.amount, answered?.budgetId], [7n * unit, "beta"]);
});

test("an AI reading is refused where the person's words do not support it", () => {
  const good: ModelPayment = { recipient: "Dev Freelance", amount: "5", category: "development", budget: null, text: null };
  const message = ["Send Dev Freelance 5 USDC for finishing the landing page"];
  assert.equal(payments(checkModelReading(message, [good], directory))[0]?.amount, 5n * unit);
  assert.match(question(checkModelReading(message, [{ ...good, amount: "500" }], directory)), /How much/);
  assert.match(question(checkModelReading(message, [{ ...good, recipient: "Pixel Hub" }], directory)), /Who should I pay/);
  assert.match(question(checkModelReading(message, [{ ...good, category: "gifts" }], directory)), /What kind/);
  assert.equal(payments(checkModelReading(message, [{ ...good, budget: "Project Beta" }], directory))[0]?.budgetId, null);
  assert.match(question(checkModelReading(["Pay Dev Freelance and Pixel Hub 10 USDC for work"],
    [{ ...good, amount: "10" }, { ...good, recipient: "Pixel Hub", amount: "5" }], directory)), /own amount/);
});

test("a budget named for one payment is not asked about for the others", () => {
  const logo: ModelPayment = { recipient: "Pixel Hub", amount: "3", category: "design", budget: "Project Beta", text: "Pixel Hub finished the logo for Beta, send them 3 USDC" };
  const servers: ModelPayment = { recipient: "Dev Freelance", amount: "2", category: "development", budget: null, text: "Dev Freelance needs 2 USDC for coding" };
  const message = ["Pixel Hub finished the logo for Beta, send them 3 USDC, and Dev Freelance needs 2 USDC for coding"];
  const read = payments(checkModelReading(message, [logo, servers], directory));
  assert.deepEqual(read.map((item) => item.budgetId === null), [false, true]);
  assert.doesNotMatch(read[1]?.purpose ?? "", /Beta/);

  const shared = ["For Beta, pay Pixel Hub 3 USDC for the logo and Dev Freelance 2 USDC for coding"];
  const unclear = checkModelReading(shared, [
    { ...logo, text: "For Beta, pay Pixel Hub 3 USDC for the logo" }, { ...servers, text: "Dev Freelance 2 USDC for coding" },
  ], directory);
  assert.match(question(unclear), /Which budget/);
});

test("the reader tries an overloaded AI provider once more", async () => {
  let calls = 0;
  const content = JSON.stringify({ payments: [{ recipient: "Dev Freelance", amount: 5, category: "development" }] });
  const result = await new InstructionReader({ baseUrl: "https://ai.example/v1", apiKey: "k", model: "m" }, async () => {
    calls += 1;
    return calls === 1 ? new Response("busy", { status: 503 }) : Response.json({ choices: [{ message: { content } }] });
  }).read(["Pay Dev Freelance 5 USDC for the website"], directory);
  assert.equal(calls, 2);
  assert.equal(result.reader, "model");
});

test("the reader falls back to built-in rules when the AI provider fails", async () => {
  const provider = { baseUrl: "https://ai.example/v1", apiKey: "k", model: "m" };
  const message = ["Pay Dev Freelance 5 USDC for the website"];
  const broken = await new InstructionReader(provider, async () => new Response("nope", { status: 500 })).read(message, directory);
  assert.equal(broken.reader, "built_in");
  assert.equal(broken.reading.kind, "payments");
  const content = JSON.stringify({ payments: [{ recipient: "Dev Freelance", amount: 5, category: "development" }] });
  const working = await new InstructionReader(provider, async () => Response.json({ choices: [{ message: { content } }] })).read(message, directory);
  assert.equal(working.reader, "model");
  assert.equal(payments(working.reading)[0]?.amount, 5n * unit);
});

test("amounts in words and joined names are written out exactly", () => {
  const cases: Array<[string, string]> = [
    ["pay dev freelance two US DC for the website", "pay Dev Freelance 2 USDC for the website"],
    ["pay Pixelhub two hundred and fifty USDC", "pay Pixel Hub 250 USDC"],
    ["pay Cloudstack twenty-five U.S.D.C for hosting", "pay Cloud Stack 25 USDC for hosting"],
    ["send one thousand two hundred dollars", "send 1200 dollars"],
    ["send a hundred USDC", "send 100 USDC"],
    ["send two point five USDC", "send 2.5 USDC"],
    ["send 2 point 5 USDC", "send 2.5 USDC"],
    ["send 2 thousand USDC", "send 2000 USDC"],
    ["one of the logos for 1,250.50 USDC", "one of the logos for 1,250.50 USDC"],
  ];
  for (const [spoken, written] of cases) assert.equal(normalizeWording(spoken, directory), written);
});

test("part of a number in words is never paid as the whole", async () => {
  const reader = new InstructionReader(null);
  for (const amount of ["two thousand 500 USDC", "2 thousand 500 USDC", "two three USDC", "one hundred 50 USDC", "2 five USDC", "2 million five USDC", "zero point five USDC"]) {
    const { reading } = await reader.read([`Pay Dev Freelance ${amount} for the website`], directory);
    assert.match(question(reading), /not sure of the amount/, amount);
  }
  const { reading } = await reader.read(["pay dev freelance fifteen US DC for the Alpha website"], directory);
  assert.equal(payments(reading)[0]?.amount, 15n * unit);
  assert.equal(payments(reading)[0]?.budgetId, "alpha");
});

const both = "Pay pixel hub 200 usdc for the alpha UI/Ux build and pay dev freelance 50 usdc for the Beta graphic design";
const pixel: ModelPayment = { recipient: "Pixel Hub", amount: "200", category: "design", budget: "Project Alpha", text: "Pay Pixel Hub 200 USDC for the alpha UI/Ux build" };
const dev: ModelPayment = { recipient: "Dev Freelance", amount: "50", category: "design", budget: "Project Beta", text: "pay Dev Freelance 50 USDC for the Beta graphic design" };
const replying = (body: unknown) => new InstructionReader({ baseUrl: "https://ai.example/v1", apiKey: "k", model: "m" },
  async () => Response.json({ choices: [{ message: { content: JSON.stringify(body) } }] }));
const summary = (reading: InstructionReading) => payments(reading).map((item) => [item.recipientId, item.amount / unit, item.categoryKey, item.budgetId]);
const expected = [["pixel", 200n, "design", "alpha"], ["dev", 50n, "design", "beta"]];

test("budgets in the person's own words are used however the AI replies", async () => {
  const replies = [
    { payments: [pixel, dev] }, [pixel, dev],
    { payments: [{ ...pixel, budget: null }, dev] }, { payments: [{ ...pixel, budget: "Alpha" }, { ...dev, budget: "beta" }] },
    { payments: [{ ...pixel, budget: null, text: "alpha UI build" }, { ...dev, budget: null, text: null }] },
  ];
  for (const reply of replies) {
    const result = await replying(reply).read([both], directory);
    assert.equal(result.reader, "model");
    assert.deepEqual(summary(result.reading), expected, show(reply));
    assert.deepEqual(payments(result.reading).map((item) => /Project Alpha/.test(item.purpose)), [true, false]);
  }
  assert.deepEqual(summary((await new InstructionReader(null).read([both], directory)).reading), expected);
  const swapped = checkModelReading([normalizeWording(both, directory)], [{ ...pixel, budget: "Project Beta" }, dev], directory);
  assert.match(question(swapped), /Which budget is the payment to Pixel Hub/);
});

test("an answer about one of several payments completes only that payment", async () => {
  const shared = "Alpha and Beta work: pay Pixel Hub 200 USDC for the logo and pay Dev Freelance 50 USDC for the Beta website";
  const reader = replying({ payments: [{ ...pixel, budget: null, text: "pay Pixel Hub 200 USDC for the logo" }, { ...dev, category: "development", text: "pay Dev Freelance 50 USDC for the Beta website" }] });
  const asked = (await reader.read([shared], directory)).reading;
  assert.ok(asked.kind === "question" && !asked.restart && asked.about === "Pixel Hub", show(asked));
  const answer = (await reader.read([shared, "Pixel Hub: Project Alpha"], directory)).reading;
  assert.deepEqual(summary(answer), [["pixel", 200n, "design", "alpha"], ["dev", 50n, "development", "beta"]]);
  assert.match(question((await reader.read([shared, "Pixel Hub: yes"], directory)).reading), /Which budget is the payment to Pixel Hub/);

  // Without the AI, and when the whole instruction is sent again instead of an answer.
  const rules = new InstructionReader(null);
  const vague = "Pay Pixel Hub 200 USDC for the Alpha work and pay Dev Freelance 50 USDC for the Beta website";
  const first = readInstruction([vague], directory);
  assert.ok(first.kind === "question" && !first.restart && first.about === "Pixel Hub", show(first));
  assert.deepEqual(summary((await rules.read([vague, "Pixel Hub: design"], directory)).reading), [["pixel", 200n, "design", "alpha"], ["dev", 50n, "development", "beta"]]);
  assert.deepEqual(summary((await rules.read([vague, `Pixel Hub: ${both}`], directory)).reading), expected);
});

test("two payments to the same payee are never completed by one answer", () => {
  const reading = readInstruction(["Pay Pixel Hub 200 USDC for Alpha and pay Pixel Hub 50 USDC for the Beta logo"], directory);
  assert.ok(reading.kind === "question" && reading.restart, show(reading));
});

test("a misspelt payee or budget is confirmed before anything is paid", async () => {
  const rules = new InstructionReader(null);
  const read = async (...messages: string[]) => (await rules.read(messages, directory)).reading;
  const typo = "Pay 5 usdc to dev freelance for beta code fixes and pay 15 usdc to pivel hub for alphs frontend redirection";
  const right = [["dev", 5n, "development", "beta"], ["pixel", 15n, "development", "alpha"]];
  const asked = await read(typo.replace("dev freelance", "dev frelance"));
  assert.equal(question(asked).replace("Dev Freelance, ", ""), 'Did you mean Pixel Hub and Project Alpha? Reply "yes" to continue.');
  assert.ok(asked.kind === "question" && !asked.restart);
  for (const yes of ["yes", "Yes please", "ok", "Pixel Hub, Project Alpha"]) assert.deepEqual(summary(await read(typo, yes)), right, yes);
  assert.deepEqual(summary(await read(typo, typo.replace("pivel", "pixel").replace("alphs", "alpha"))), right);
  assert.match(question(await read(typo, "maybe")), /Did you mean/);
  assert.match(question(await read(typo, "no")), /won't make that payment/);
  assert.match(question(await read(typo, "yes but only 10")), /Did you mean/);

  const cases: Array<[string, RegExp]> = [
    ["Pay pixle hub 5 USDC for the logo", /Pixel Hub\?/], ["Pay devfreelanc 5 USDC for code", /Dev Freelance\?/],
    ["Pay pixel 5 USDC for the logo", /Pixel Hub\?/], ["Pay Dev Freelance 5 USDC for the alpa website", /Project Alpha\?/],
    ["Pay Dev Freelance 5 USDC for the Alpha website and Pixel Hub 5 USDC and 6 USDC for the alpah logo", /Project Alpha\?/],
  ];
  for (const [text, expectedQuestion] of cases) assert.match(question(await read(text)), expectedQuestion, text);
});

test("ordinary words are not mistaken for misspelt names", async () => {
  const rules = new InstructionReader(null);
  for (const text of [
    "Pay Dev Freelance 5 USDC for the best meta website", "Pay Pixel Hub 5 USDC for the Beta logo",
    "Pay Cloud Stack 5 USDC for the move to cloud hosting", "Pay Dev Freelance 5 USDC for the full stack app",
  ]) assert.equal((await rules.read([text], directory)).reading.kind, "payments", text);
});

test("one unclear payment does not hold up the clear ones, and is never paid without an answer", async () => {
  const rules = new InstructionReader(null);
  const typo = "Pay 5 usdc to dev freelance for alpha code fixes and pay 15 usdc to pivel hub for alphs frontend redirection";
  const result = await rules.read([typo], directory);
  assert.deepEqual(summary(result.reading), [["dev", 5n, "development", "alpha"]]);
  assert.match(result.remaining?.question ?? "", /Did you mean Pixel Hub and Project Alpha\?/);
  assert.deepEqual(result.remaining?.recipientIds, ["pixel"]);
  const rest = await rules.read([result.remaining?.message ?? "", "yes"], directory);
  assert.deepEqual(summary(rest.reading), [["pixel", 15n, "development", "alpha"]]);
  assert.equal(rest.remaining, undefined);

  // The same applies to any other missing detail about one payment.
  const vague = await rules.read(["Pay Pixel Hub 200 USDC for the Alpha work and pay Dev Freelance 50 USDC for the Beta website"], directory);
  assert.deepEqual(summary(vague.reading), [["dev", 50n, "development", "beta"]]);
  assert.deepEqual(summary((await rules.read([vague.remaining?.message ?? "", "design"], directory)).reading), [["pixel", 200n, "design", "alpha"]]);

  // When the payments may share a detail, everything waits.
  for (const text of [
    "For Beta, pay Dev Freelance 5 USDC for code and pivel hub 3 USDC for the logo",
    "Pay Dev Freelance 5 USDC for the Beta website and pivel hub 3 USDC for the logo",
    "Pay Dev Freelance 5 USDC for the Beta website and Dev Frelance 3 USDC for the Alpha website",
    "Pay Dev Freelance 5 USDC for the Beta website and pivel hub 3 USDC for the Alpha logo if it is ready",
  ]) {
    const held = await rules.read([text], directory);
    assert.equal(held.reading.kind, "question", text);
    assert.equal(held.remaining, undefined, text);
  }
});
