/**
 * An Oracle stream the caller aborts still cost money: the provider bills the
 * whole prompt as soon as it accepts the request. But an aborted stream ends
 * before the provider reports usage, so `askStream` saw 0 tokens and netted
 * the reservation back out of the ledger, and an aborted question counted for
 * nothing against MAX_ORACLE_COST_USD_PER_DAY (KNOWN_ISSUES §0be). These pin
 * what one question adds to the ledger: max(actual cost, reservation) when
 * aborted after the provider call, nothing when aborted before it, the
 * actual cost when not aborted.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const RESERVATION = 0.05;

// Each SDK mock streams one delta and, when the test is going to abort,
// waits for it; on abort it ends the way the real SDK did against a local
// server (KNOWN_ISSUES §0be): Anthropic's finalMessage() rejects, OpenAI's
// iterator just stops.
let willAbort = false;
const waitForAbort = (signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (!willAbort || !signal || signal.aborted) return resolve();
    signal.addEventListener("abort", () => resolve(), { once: true });
  });
const abortError = () => Object.assign(new Error("Request was aborted."), { name: "AbortError" });

vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = {
      stream: (_req: unknown, opts?: { signal?: AbortSignal }) => {
        const signal = opts?.signal;
        return {
          async *[Symbol.asyncIterator]() {
            yield { type: "content_block_delta", delta: { type: "text_delta", text: "Hel" } };
            await waitForAbort(signal);
            if (!signal?.aborted) {
              yield { type: "content_block_delta", delta: { type: "text_delta", text: "lo" } };
            }
          },
          finalMessage: async () => {
            if (signal?.aborted) throw abortError();
            return { model: "claude-sonnet-4-6", stop_reason: "end_turn", usage: { input_tokens: 4000, output_tokens: 500 } };
          },
        };
      },
    };
  },
}));

vi.mock("openai", () => ({
  default: class {
    chat = {
      completions: {
        create: async (_req: unknown, opts?: { signal?: AbortSignal }) => {
          const signal = opts?.signal;
          return (async function* () {
            yield { choices: [{ delta: { content: "Hel" }, finish_reason: null }] };
            await waitForAbort(signal);
            if (signal?.aborted) return;
            yield { choices: [{ delta: { content: "lo" }, finish_reason: "stop" }] };
            yield { choices: [], usage: { prompt_tokens: 4000, completion_tokens: 500 } };
          })();
        },
      },
    };
  },
}));

vi.mock("@brain/db", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  db: { $queryRawUnsafe: async () => [], session: { findMany: async () => [] } },
}));

vi.mock("../embedding.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  embed: async () => [0.1, 0.2, 0.3],
}));

const recorded: { model: string; usage: { input: number; output: number }; reservedUsd: number }[] = [];
vi.mock("../cost.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  reserveCapSlot: async () => ({ spentUsd: 0, capUsd: 10, reservedUsd: RESERVATION }),
  recordCall: async (_userId: string, model: string, usage: { input: number; output: number }, reservedUsd = 0) => {
    recorded.push({ model, usage, reservedUsd });
  },
}));

const { askStream } = await import("../oracle.js");
const { pricePerCall } = await import("../cost.js");

/** What the question added to the day's ledger: the reservation plus recordCall's delta. */
function ledgerTotal(): number {
  expect(recorded).toHaveLength(1);
  const [r] = recorded;
  if (!r) throw new Error("recordCall was not called");
  return RESERVATION + pricePerCall(r.model, r.usage) - r.reservedUsd;
}

async function ask(abortAfterFirstDelta: boolean, abortBeforeStart = false): Promise<string> {
  willAbort = abortAfterFirstDelta;
  const ac = new AbortController();
  if (abortBeforeStart) ac.abort();
  let text = "";
  for await (const ev of askStream("user-1", { question: "why?" }, { signal: ac.signal })) {
    if (ev.kind === "delta") {
      text += ev.text;
      if (abortAfterFirstDelta) ac.abort();
    }
  }
  return text;
}

describe.each([
  ["anthropic", "claude-sonnet-4-6"],
  ["openai", "gpt-4o-mini"],
])("askStream on the %s path", (_provider, model) => {
  beforeEach(() => {
    recorded.length = 0;
    delete process.env.ANTHROPIC_BASE_URL;
    process.env.ORACLE_MODEL = model;
  });

  it("charges an aborted question at least the reservation", async () => {
    expect(await ask(true)).toBe("Hel");
    expect(ledgerTotal()).toBeCloseTo(RESERVATION, 10);
  });

  it("charges nothing when the caller left before the provider was called", async () => {
    expect(await ask(false, true)).toBe("");
    expect(ledgerTotal()).toBeCloseTo(0, 10);
  });

  it("charges a completed question its actual cost, reservation netted out", async () => {
    expect(await ask(false)).toBe("Hello");
    expect(ledgerTotal()).toBeCloseTo(pricePerCall(model, { input: 4000, output: 500 }), 10);
  });
});
