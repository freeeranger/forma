/** When something happened, as people say it. */

const midnight = (at: number) => new Date(at).setHours(0, 0, 0, 0);
const daysAgo = (at: number, now: number) => Math.round((midnight(now) - midnight(at)) / 86_400_000);

/** "Monday" within a week, then "Mar 4". */
function dayName(at: number, now: number): string {
  const days = daysAgo(at, now);
  if (days > 0 && days < 7) return new Date(at).toLocaleDateString(undefined, { weekday: "long" });
  const sameYear = new Date(at).getFullYear() === new Date(now).getFullYear();
  return new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
}

/** "just now", "5 min ago", "3 h ago", "yesterday", "Monday", "Mar 4". */
export function relativeDate(at: number, now = Date.now()): string {
  const min = Math.round((now - at) / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const days = daysAgo(at, now);
  if (days === 0) return `${Math.round(min / 60)} h ago`;
  return days === 1 ? "yesterday" : dayName(at, now);
}

/** To tell moments apart: "Today, 7:24 PM", "Yesterday, 7:24 PM", "Monday, 7:24 PM", "Mar 4, 7:24 PM". */
export function dateTime(at: number, now = Date.now()): string {
  const days = daysAgo(at, now);
  const day = days === 0 ? "Today" : days === 1 ? "Yesterday" : dayName(at, now);
  return `${day}, ${new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
}
