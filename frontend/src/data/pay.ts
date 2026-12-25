import type { StatusTheme } from "./status";

const PER_YEAR: Record<string, number> = {
  Year: 1,
  Month: 12,
  Week: 52,
  Day: 260,
  Hour: 2080,
};

export type PayBand = {
  lower: number;
  upper: number;
  label: string;
  theme: StatusTheme;
};

export function payBand(
  ctc: number | null | undefined,
  currency: string | null | undefined,
  range: {
    lower?: number | null;
    upper?: number | null;
    currency?: string | null;
    per?: string | null;
  }
): PayBand | null {
  const per = PER_YEAR[range.per || "Month"];
  const lower = (range.lower ?? 0) * (per ?? 0);
  const upper = (range.upper ?? 0) * (per ?? 0);
  if (!ctc || !lower || !upper || upper <= lower) return null;
  if (range.currency && currency && range.currency !== currency) return null;
  if (ctc < lower) return { lower, upper, label: "Below band", theme: "amber" };
  if (ctc > upper) return { lower, upper, label: "Over band", theme: "red" };
  return { lower, upper, label: "Inside band", theme: "green" };
}
