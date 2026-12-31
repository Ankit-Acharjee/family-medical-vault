const time = new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  }),
  date = new Intl.DateTimeFormat(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

/** Friendly local time: "Today, 3:42 PM", "Yesterday, 9:10 AM" or "12 Dec 2026, 4:05 PM". */
export function formatWhen(value: string | Date, now: Date = new Date()) {
  const at = new Date(value);
  if (!Number.isFinite(at.getTime())) return '';
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const day =
    dayKey(at) === dayKey(now)
      ? 'Today'
      : dayKey(at) === dayKey(yesterday)
        ? 'Yesterday'
        : date.format(at);
  return `${day}, ${time.format(at)}`;
}
