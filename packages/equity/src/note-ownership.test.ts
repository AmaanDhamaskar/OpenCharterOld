import { describe, expect, it } from "vitest";
import cases from "../test/golden/note-ownership.json";
import { ExactValue } from "./exact-value.ts";
import { waterfallWithFinancingPrices } from "./liquidation-waterfall.ts";
import {
  applyNoteOwnership,
  type ConfirmedOwnershipNote,
  type IndependentNoteFinancing,
} from "./note-ownership.ts";
import { priceRound } from "./priced-round.ts";
import { applyScenarioOwnershipStage } from "./scenario-ownership.ts";

type Terms = ConfirmedOwnershipNote["terms"];

const currency = "USD";
const conversionDate = "2027-01-01";
const poolHolderId = "available-pool";
const poolClassId = "option";

function ratio(value: ExactValue): string {
  return `${value.numerator}/${value.denominator}`;
}

function project(value: unknown): unknown {
  if (value instanceof ExactValue) return ratio(value);
  if (typeof value === "bigint") return String(value);
  if (Array.isArray(value)) return value.map(project);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, field]) => [key, project(field)]),
  );
}

function scenario(fixture = cases[0]) {
  const founder = BigInt(fixture.opening.founder);
  const shared = BigInt(fixture.opening.shared);
  const pool = BigInt(fixture.opening.pool);
  const opening = {
    fullyDilutedShares: founder + shared + pool,
    holders: [
      { id: "founder", shares: founder },
      { id: "shared", shares: shared },
    ],
    classes: [
      { id: "common", shares: founder + shared },
      { id: poolClassId, shares: pool },
    ],
    availablePool: {
      holderId: poolHolderId,
      classId: poolClassId,
      shares: pool,
    },
  };
  const round = priceRound({
    classId: "preferred",
    pricingShares: opening.fullyDilutedShares,
    valuation: {
      basis: fixture.round.basis as "pre-money" | "post-money",
      amount: fixture.round.valuation,
    },
    baseCash: fixture.round.baseCash,
    checks: [],
    remainderHolderId: "cash-investor",
  });
  const financing: IndependentNoteFinancing = {
    basis: "independent-of-notes",
    currency,
    conversionDate,
    round,
  };
  const notes: ConfirmedOwnershipNote[] = fixture.notes.map((note) => ({
    noteId: note.noteId,
    holderId: note.holderId,
    classId: note.classId,
    terms: {
      principal: { amount: note.principal, currency },
      annualRate: note.annualRate,
      accrualStart: "2026-01-01",
      conversionDate,
      dayCount: { convention: "ACTUAL_365" },
      accrual: { method: "SIMPLE" },
      interestTreatment: note.interestTreatment as Terms["interestTreatment"],
      cap: note.cap && {
        basis: "fixed",
        valuation: note.cap.valuation,
        capitalizationShares: BigInt(note.cap.capitalizationShares),
      },
      discountRate: note.discountRate,
      priceChoice: note.priceChoice as Terms["priceChoice"],
      shareRounding: note.shareRounding as Terms["shareRounding"],
    },
  }));
  return { opening, financing, notes, round };
}

function freeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

describe("confirmed note ownership", () => {
  it.each(cases)("$name", (fixture) => {
    const { opening, financing, notes, round } = freeze(scenario(fixture));
    const { expected } = fixture;
    const result = applyNoteOwnership(opening, financing, notes);
    expect(ratio(result.financing.roundPrice.amount)).toBe(fixture.round.price);
    expect(String(round.classDelta.shares)).toBe(fixture.round.cashShares);
    expect(String(result.convertedShares)).toBe(expected.convertedShares);
    expect(String(result.closingFullyDilutedShares)).toBe(
      expected.closingShares,
    );
    expect(
      result.conversions.map((conversion) => ({
        noteId: conversion.noteId,
        accruedInterest: ratio(conversion.accruedInterest.amount),
        unconvertedInterest: ratio(conversion.unconvertedInterest.amount),
        conversionBasis: ratio(conversion.conversionBasis.amount),
        conversionPrice: ratio(conversion.conversionPrice.amount),
        priceSources: conversion.priceSources,
        exactShares: ratio(conversion.exactShares),
        shares: String(conversion.shares),
        shareResidual: ratio(conversion.shareResidual.amount),
        moneyResidual: ratio(conversion.moneyResidual.amount),
      })),
    ).toEqual(expected.conversions);
    const { after, before, holders } = result.ownership;
    for (const axis of ["holders", "classes"] as const) {
      expect(
        Object.fromEntries(
          after[axis].map(({ id, shares }) => [id, String(shares)]),
        ),
      ).toEqual(expected[axis]);
    }
    expect(before.availablePool).toEqual(opening.availablePool);
    expect(after.availablePool).toEqual(opening.availablePool);
    const founder = holders.find(({ id }) => id === "founder");
    expect(ratio(founder!.after.percentage!)).toBe(expected.founderPercent);

    expect(
      result.classPrices.map(({ classId, status, issuePrice, sources }) => ({
        classId,
        status,
        amount: issuePrice && ratio(issuePrice.amount),
        sources: sources.map(
          (source) =>
            `${source.kind === "cash" ? "cash" : source.noteId} ${ratio(source.amount)}`,
        ),
      })),
    ).toEqual(expected.classPrices);

    const cashClose = applyScenarioOwnershipStage(after, {
      holderDeltas: round.holderDeltas,
      classDeltas: [round.classDelta],
      closingFullyDilutedShares:
        result.closingFullyDilutedShares + round.classDelta.shares,
    });
    expect(String(cashClose.after.fullyDilutedShares)).toBe(
      expected.afterCashShares,
    );
    expect(cashClose.after.availablePool).toEqual(opening.availablePool);
    const reversed = [...notes].reverse();
    const reordered = applyNoteOwnership(opening, financing, reversed);
    expect(project(reordered)).toEqual(project(result));
  });

  it("passes compatible recurring prices to T97", () => {
    const { opening, financing, notes } = scenario(cases[1]);
    const { classPrices } = applyNoteOwnership(opening, financing, notes);
    const preferred = {
      seniority: "1",
      preferenceMultiple: "1",
      election: "retain",
      conversionAllowed: false,
      participation: "none",
    } as const;
    const payout = waterfallWithFinancingPrices(
      {
        proceeds: { currency, amount: "7" },
        payoutScale: 2,
        classes: [
          { classId: "common", kind: "common", outstandingShares: 3n },
          {
            classId: "note-preferred",
            kind: "preferred",
            outstandingShares: 3n,
            preferred,
          },
          {
            classId: "preferred",
            kind: "preferred",
            outstandingShares: 6n,
            preferred,
          },
        ],
      },
      classPrices.map(({ issuePrice }) => issuePrice!),
    );
    expect(payout.allocations.map(({ payoutUnits }) => payoutUnits)).toEqual([
      150n,
      150n,
      400n,
    ]);
  });

  it("reports a mix from note and cash issuance even with one note", () => {
    const { opening, financing, notes } = scenario();
    const result = applyNoteOwnership(opening, financing, [notes[0]]);
    expect(result.classPrices[0]).toMatchObject({
      classId: "preferred",
      status: "mixed",
      issuePrice: null,
    });
    const withoutCash = {
      ...financing,
      round: {
        ...financing.round,
        classDelta: { classId: "preferred", shares: 0n },
      },
    };
    expect(
      applyNoteOwnership(opening, withoutCash, [notes[0]]).classPrices[0],
    ).toMatchObject({ status: "uniform" });
    const noteOnly = applyNoteOwnership(opening, withoutCash, [
      notes[0],
      notes[2],
    ]);
    expect(noteOnly.classPrices[0]).toMatchObject({
      status: "mixed",
      issuePrice: null,
    });
  });

  it("rejects invalid financing basis, date, currency and price", () => {
    const { opening, financing, notes } = scenario();
    const fakeExact: object = Object.create(ExactValue.prototype);
    const oversizedPrice = ExactValue.fromInteger(10n ** 256n);
    for (const patch of [
      { basis: "includes-notes" },
      { conversionDate: "2027-02-29" },
      { currency: "usd" },
      { currency: "EUR" },
      { round: { ...financing.round, price: "2" } },
      { round: { ...financing.round, price: ExactValue.fromInteger(0n) } },
      { round: { ...financing.round, price: fakeExact } },
      { round: { ...financing.round, price: oversizedPrice } },
    ]) {
      expect(() =>
        applyNoteOwnership(
          opening,
          { ...financing, ...patch } as IndependentNoteFinancing,
          notes,
        ),
      ).toThrow();
    }
  });

  it("rejects invalid terms, duplicate notes and pool destinations", () => {
    const { opening, financing, notes } = scenario();
    const note = notes[0];
    expect(() => applyNoteOwnership(opening, financing, [note, note])).toThrow(
      /duplicate/i,
    );
    for (const patch of [
      { conversionDate: "2027-01-02" },
      { principal: { amount: "4", currency: "EUR" } },
      { cap: { ...notes[1].terms.cap, basis: "includes-notes" } },
      { cap: { ...notes[1].terms.cap, capitalizationShares: 10n ** 128n } },
      { discountRate: "1" },
      { priceChoice: "cap" },
      { roundPrice: { amount: "1", currency } },
      { poolIncrease: 1n },
    ]) {
      const terms = { ...note.terms, ...patch } as Terms;
      expect(() =>
        applyNoteOwnership(opening, financing, [{ ...note, terms }]),
      ).toThrow();
    }
    expect(() =>
      applyNoteOwnership(opening, financing, [
        { ...note, holderId: poolHolderId },
      ]),
    ).toThrow(/pool/i);
    expect(() =>
      applyNoteOwnership(opening, financing, [
        { ...note, classId: poolClassId },
      ]),
    ).toThrow(/pool/i);
  });

  it("bounds work and rejects invalid ownership or accessor terms", () => {
    const { opening, financing, notes } = scenario();
    const note = notes[0];
    const atLimit = Array.from({ length: 64 }, (_, index) => ({
      ...note,
      noteId: `synthetic-${index}`,
    }));
    expect(
      applyNoteOwnership(opening, financing, atLimit).convertedShares,
    ).toBe(256n);
    expect(() =>
      applyNoteOwnership(opening, financing, [...atLimit, note]),
    ).toThrow(/size limit/i);
    expect(() =>
      applyNoteOwnership(
        opening,
        financing,
        new Array<ConfirmedOwnershipNote>(1),
      ),
    ).toThrow(/dense/i);
    const getter = Object.defineProperty({ ...note.terms }, "conversionDate", {
      get: () => {
        expect.unreachable("Note input accessor was invoked");
      },
    });
    expect(() =>
      applyNoteOwnership(opening, financing, [{ ...note, terms: getter }]),
    ).toThrow(TypeError);
    expect(() =>
      applyNoteOwnership(
        { ...opening, fullyDilutedShares: 1n },
        financing,
        notes,
      ),
    ).toThrow(/axes/i);
    const unchanged = applyNoteOwnership(opening, financing, []);
    expect(unchanged.ownership.after).toEqual(unchanged.ownership.before);
    expect(unchanged.classPrices).toEqual([]);
  });
});
