import { expect, test } from "vitest";
import { commandSchema, commands, initialView, reduceView } from "./commands";

test("command validation rejects malformed, unknown, and extra input", () => {
  for (const value of [
    null,
    { type: "date.set", date: "2026-02-30" },
    { type: "interval.select", index: -1 },
    { type: "interval.select", index: 1.5 },
    { type: "source.open", source: "unknown", link: "provider" },
    { type: "disclosure.set", id: "coverage", open: "true" },
    { type: "navigate", to: "https://example.com/" },
    { type: "evidence.close", extra: true },
  ]) {
    expect(commandSchema.safeParse(value).success).toBe(false);
  }
  expect(new Set(commands).size).toBe(commands.length);
});

test("disclosures have independent, explicit open and close state", () => {
  const borders = reduceView(
    initialView,
    { type: "disclosure.set", id: "borders", open: true },
    null,
  );
  const both = reduceView(borders, { type: "disclosure.set", id: "coverage", open: true }, null);
  const coverage = reduceView(both, { type: "disclosure.set", id: "borders", open: false }, null);
  expect(initialView.disclosures.borders).toBe(false);
  expect(both.disclosures.borders).toBe(true);
  expect(coverage.disclosures).toEqual({ ...initialView.disclosures, coverage: true });
});

test("view, tariff and evidence update independently", () => {
  const view = reduceView(initialView, { type: "timeline.view", view: "demand" }, null);
  const tariff = reduceView(view, { type: "tariff.select", tariff: "PV" }, null);
  const open = reduceView(tariff, { type: "evidence.open", source: "flows" }, { x: 3, y: 4 });
  expect(open).toMatchObject({
    view: "demand",
    tariff: "PV",
    evidence: { source: "flows", origin: { x: 3, y: 4 } },
  });
  expect(reduceView(open, { type: "evidence.close" }, null)).toEqual(tariff);
});

test("reselecting the active view or tariff preserves state", () => {
  const view = reduceView(initialView, { type: "timeline.view", view: "demand" }, { x: 1, y: 2 });
  expect(reduceView(view, { type: "timeline.view", view: "demand" }, { x: 3, y: 4 })).toBe(view);

  const tariff = reduceView(view, { type: "tariff.select", tariff: "G11" }, { x: 1, y: 2 });
  expect(reduceView(tariff, { type: "tariff.select", tariff: "G11" }, { x: 3, y: 4 })).toBe(tariff);
});
