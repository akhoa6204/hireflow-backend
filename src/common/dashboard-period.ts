const VIETNAM_OFFSET = 7 * 60 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;

export type DashboardPeriod = "week" | "month" | "quarter";

export type PeriodWindow = {
  from: Date;
  to: Date;
  previousFrom: Date;
};

function local(date: Date) {
  return new Date(date.valueOf() + VIETNAM_OFFSET);
}

function utc(localDate: Date) {
  return new Date(localDate.valueOf() - VIETNAM_OFFSET);
}

/** Start of the Vietnam calendar day that contains `now`. */
export function vietnamDayStart(now: Date) {
  const day = local(now);
  return utc(new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate())));
}

/** Current Vietnam calendar week (Monday start), month or quarter, plus the start of the one before. */
export function periodWindow(period: DashboardPeriod, now: Date): PeriodWindow {
  const day = local(now);
  const year = day.getUTCFullYear();
  const month = day.getUTCMonth();
  if (period === "week") {
    const from = new Date(vietnamDayStart(now).valueOf() - ((day.getUTCDay() + 6) % 7) * DAY);
    return { from, to: new Date(from.valueOf() + 7 * DAY), previousFrom: new Date(from.valueOf() - 7 * DAY) };
  }
  const span = period === "month" ? 1 : 3;
  const first = period === "month" ? month : month - (month % 3);
  return {
    from: utc(new Date(Date.UTC(year, first, 1))),
    to: utc(new Date(Date.UTC(year, first + span, 1))),
    previousFrom: utc(new Date(Date.UTC(year, first - span, 1))),
  };
}

export const funnelStages = ["SCREENING", "INTERVIEW", "EVALUATION", "OFFER", "HIRED"] as const;

/** Furthest pipeline stage an application has reached, from its current status and status history. */
export function furthestStage(status: string, history: string[]) {
  let furthest = -1;
  for (const value of [status, ...history]) {
    furthest = Math.max(furthest, funnelStages.indexOf(value as (typeof funnelStages)[number]));
  }
  return furthest;
}

/** Cumulative funnel: how many applications reached each stage or a later one. */
export function cumulativeFunnel(rows: { status: string; history: string[] }[]) {
  const counts = funnelStages.map(() => 0);
  for (const row of rows) {
    const furthest = furthestStage(row.status, row.history);
    for (let index = 0; index <= furthest; index += 1) counts[index] += 1;
  }
  return funnelStages.map((stage, index) => ({ stage, count: counts[index] }));
}

export function averageDays(spans: { from: Date; to: Date }[]) {
  if (!spans.length) return null;
  const total = spans.reduce((sum, span) => sum + (span.to.valueOf() - span.from.valueOf()), 0);
  return Math.round((total / spans.length / DAY) * 10) / 10;
}
