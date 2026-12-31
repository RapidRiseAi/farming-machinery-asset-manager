/**
 * What a tank's card says, from one row of `public.fuel_tank_balances` (20261230090000): what is in it by the last time
 * it was measured plus what moved since, and whether that measurement agreed with the count before it.
 *
 * Pure, for the fuel page and the assistant alike.
 */

type Figure = number | string | null;

export type TankBalanceRow = {
  tank_id: string;
  /** Everything that ever came in and went out, moves between tanks too. */
  delivered_litres: Figure;
  issued_litres: Figure;
  balance_litres: Figure;
  dipped_on: string | null;
  dip_litres: Figure;
  book_at_dip_litres: Figure;
  /** Since the last dip, or of all time for a tank nobody measured; `moved` is in less out. */
  since_bought_litres: Figure;
  since_drawn_litres: Figure;
  since_moved_litres: Figure;
  previous_dip_on: string | null;
};

export type TankStanding = {
  /** Something to count from: a measurement, or diesel written in. With only draws the sum says nothing about the tank. */
  known: boolean;
  litres: number;
  percent: number | null;
  /** Below `LOW_TANK_PCT` of what it holds. */
  low: boolean;
  belowZero: boolean;
  /** The day it was measured and is counted from. */
  since: string | null;
  bought: number;
  drawn: number;
  moved: number;
  /**
   * The last measurement. `off` is what it found less what the count said; null where there was no count to compare with.
   * `close` is a difference no bigger than a stick can tell, `large` one that is a question.
   */
  measured: { on: string; litres: number; expected: number; off: number | null; close: boolean; large: boolean } | null;
};

/** A tank below this share of what it holds says so in words. */
const LOW_TANK_PCT = 15;

/** How far a measurement may be off before it is a question: `app.check_fuel_dip` raises its flag at the same point. */
export function dipMargin(capacity: number | null, expected: number): number {
  return Math.max(50, 0.05 * (capacity || Math.abs(expected)));
}

/** Reading a wet mark off a stick is not weighing it: one part in a hundred of the tank, ten litres at the least. */
function stickMargin(capacity: number | null, expected: number): number {
  return Math.max(10, 0.01 * (capacity || Math.abs(expected)));
}

const n = (v: Figure) => Number(v ?? 0) || 0;

export function tankStanding(row: TankBalanceRow | undefined, capacityL: number | null): TankStanding {
  const capacity = capacityL && capacityL > 0 ? capacityL : null;
  const litres = n(row?.balance_litres ?? 0);
  const keepsBook = n(row?.delivered_litres ?? 0) > 0;
  const since = row?.dipped_on ?? null;
  const known = keepsBook || since != null;
  const percent = known && capacity ? Math.round((Math.max(0, litres) / capacity) * 100) : null;

  let measured: TankStanding["measured"] = null;
  if (row && since && row.dip_litres != null) {
    const found = n(row.dip_litres);
    const expected = n(row.book_at_dip_litres);
    const off = found - expected;
    // The first measurement of a tank that held diesel before its records began finds more than was ever written in:
    // that is what was in it, not a difference. And a tank nobody writes deliveries into has nothing to compare with.
    const compared = keepsBook && !(row.previous_dip_on == null && off > 0);
    measured = {
      on: since, litres: found, expected, off: compared ? off : null,
      close: !compared || Math.abs(off) <= stickMargin(capacity, expected),
      large: compared && Math.abs(off) > dipMargin(capacity, expected),
    };
  }

  return {
    known,
    litres,
    percent,
    low: percent != null && percent < LOW_TANK_PCT,
    belowZero: known && litres < -0.5,
    since,
    bought: n(row?.since_bought_litres ?? 0),
    drawn: n(row?.since_drawn_litres ?? 0),
    moved: n(row?.since_moved_litres ?? 0),
    measured,
  };
}
