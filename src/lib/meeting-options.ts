/** Client-safe option lists for Minutes of Meeting. */
export const MEETING_CATEGORIES = ["internal", "client", "vendor", "other"] as const;
export type MeetingCategory = (typeof MEETING_CATEGORIES)[number];
export const MEETING_CATEGORY_LABEL: Record<MeetingCategory, string> = { internal: "Internal", client: "Client", vendor: "Vendor", other: "Other" };

export const MEETING_VISIBILITY = ["attendees", "department", "everyone"] as const;
export type MeetingVisibility = (typeof MEETING_VISIBILITY)[number];
export const MEETING_VISIBILITY_LABEL: Record<MeetingVisibility, string> = {
  attendees: "Attendees only",
  department: "A department",
  everyone: "Everyone at BOEMI",
};

export const RECURRENCES = ["weekly", "biweekly", "monthly"] as const;
export type Recurrence = (typeof RECURRENCES)[number];
export const RECURRENCE_LABEL: Record<Recurrence, string> = { weekly: "Every week", biweekly: "Every 2 weeks", monthly: "Every month" };
export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;

const dayNum = (ymd: string) => Math.floor(Date.parse(`${ymd}T00:00:00Z`) / 86_400_000);
const isoWeekday = (ymd: string) => ((new Date(`${ymd}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;

/** Is `day` (yyyy-mm-dd, WIB) a meeting day of this schedule? */
export function meetsOn(t: { recurrence: string | null; weekday: number | null; monthDay: number | null; startsOn: string | null }, day: string): boolean {
  if (!t.recurrence) return false;
  if (t.startsOn && day < t.startsOn) return false;
  if (t.recurrence === "monthly") return Number(day.slice(8)) === t.monthDay;
  if (isoWeekday(day) !== t.weekday) return false;
  if (t.recurrence === "weekly") return true;
  // biweekly: every other week counted from the first meeting day (or its week).
  const anchor = t.startsOn ?? day;
  const weeks = Math.floor((dayNum(day) - dayNum(anchor)) / 7);
  return weeks % 2 === 0;
}

/** Next `n` meeting days from `from` (inclusive). */
export function nextMeetingDays(t: Parameters<typeof meetsOn>[0], from: string, n = 3): string[] {
  const out: string[] = [];
  let d = dayNum(from);
  for (let i = 0; i < 400 && out.length < n; i++, d++) {
    const ymd = new Date(d * 86_400_000).toISOString().slice(0, 10);
    if (meetsOn(t, ymd)) out.push(ymd);
  }
  return out;
}

export function scheduleLabel(t: { recurrence: string | null; weekday: number | null; monthDay: number | null; time: string }) {
  if (!t.recurrence) return "No schedule";
  if (t.recurrence === "monthly") return `Every month on day ${t.monthDay} · ${t.time} WIB`;
  return `${t.recurrence === "weekly" ? "Every" : "Every other"} ${WEEKDAYS[(t.weekday ?? 1) - 1]} · ${t.time} WIB`;
}
