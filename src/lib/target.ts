/** How many members are needed to reach the target income. Only membership fees count, not profit on goods. Whole paise. */
import { inclusiveTax, type Paise } from './money';

/** ₹50,000 a month. The same default as in supabase/migrations/0019_target_income.sql. */
export const DEFAULT_TARGET_INCOME: Paise = 5_000_000;

export interface TargetInput {
  target: Paise;
  /** Monthly fees of the plans that are on sale now. */
  activeFees: readonly Paise[];
  /** One per member who pays next month: their own plan's fee, or null when they have no plan. */
  memberFees: readonly (Paise | null)[];
  /** GST contained in the fee, basis points. It goes to the government, so it is not income. */
  gstBp: number;
}

export interface TargetResult {
  target: Paise;
  /** What the paying members bring in a month (without GST). */
  income: Paise;
  members: number;
  /** More members needed, each at the cheapest fee. null when there is no plan to sell. */
  more: number | null;
  /** The cheapest fee on sale (with GST, as the customer pays it). */
  fee: Paise | null;
}

export function membersNeeded({ target, activeFees, memberFees, gstBp }: TargetInput): TargetResult {
  const net = (fee: Paise) => fee - inclusiveTax(fee, gstBp);
  const fee = activeFees.length ? Math.min(...activeFees) : null;
  const income = memberFees.reduce<Paise>((s, f) => s + net(f ?? fee ?? 0), 0);
  const gap = Math.max(0, target - income);
  const each = fee === null ? 0 : net(fee);
  return { target, income, members: memberFees.length, more: gap === 0 ? 0 : each > 0 ? Math.ceil(gap / each) : null, fee };
}
