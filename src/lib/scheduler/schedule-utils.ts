/**
 * Pure schedule & alert helpers with zero runtime dependencies (safe to import
 * from both tools and the background scheduler without circular references).
 */
export function computeNextRunAt(
  intervalMinutes: number,
  dailyTime?: string | null,
  fromDate = new Date()
): string {
  if (dailyTime && /^\d{1,2}:\d{2}$/.test(dailyTime.trim())) {
    const [hStr, mStr] = dailyTime.trim().split(":");
    const hour = Math.min(23, Math.max(0, Number(hStr)));
    const minute = Math.min(59, Math.max(0, Number(mStr)));

    const candidate = new Date(fromDate.getTime());
    candidate.setHours(hour, minute, 0, 0);
    if (candidate.getTime() <= fromDate.getTime() + 10_000) {
      candidate.setDate(candidate.getDate() + 1);
    }
    return candidate.toISOString();
  }

  const safeMinutes = Math.max(5, Math.round(intervalMinutes));
  return new Date(fromDate.getTime() + safeMinutes * 60_000).toISOString();
}

export function evaluateWatcherAlert(
  replyText: string,
  onlyAlertIf: string | null
): { shouldAlert: boolean; cleanText: string } {
  const trimmed = replyText.trim();
  if (!onlyAlertIf) {
    return {
      shouldAlert: true,
      cleanText: trimmed.replace(/^\[(ALERT|NO_ALERT)\]\s*/i, ""),
    };
  }

  if (/^\[NO_ALERT\]/i.test(trimmed)) {
    return {
      shouldAlert: false,
      cleanText: trimmed.replace(/^\[NO_ALERT\]\s*/i, ""),
    };
  }

  return {
    shouldAlert: true,
    cleanText: trimmed.replace(/^\[ALERT\]\s*/i, ""),
  };
}
