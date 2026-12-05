const VIETNAM_OFFSET = 7 * 60 * 60 * 1000;

export function addVietnamCalendarMonths(date: Date, months: number): Date {
  const local = new Date(date.valueOf() + VIETNAM_OFFSET);
  const day = local.getUTCDate();
  local.setUTCDate(1);
  local.setUTCMonth(local.getUTCMonth() + months);
  const last = new Date(
    Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + 1, 0),
  ).getUTCDate();
  local.setUTCDate(Math.min(day, last));
  return new Date(local.valueOf() - VIETNAM_OFFSET);
}
