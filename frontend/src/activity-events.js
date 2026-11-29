export const MAX_EVENTS = 180;

const LIKE_COMBO_WINDOW_SECONDS = 3;
const GIFT_COMBO_WINDOW_SECONDS = 60;

export function appendRoomEvent(events, event) {
  const isLike = event.kind === "like";
  const comboKey = isLike ? String(event.user?.id || event.user?.unique_id || "") : event.key;
  if ((!isLike && event.kind !== "gift") || !comboKey) return [...events, event].slice(-MAX_EVENTS);

  for (let index = events.length - 1; index >= 0; index -= 1) {
    const previous = events[index];
    const previousKey = isLike
      ? String(previous.user?.id || previous.user?.unique_id || "")
      : previous.key;
    if (previous.kind !== event.kind || previousKey !== comboKey) continue;
    const elapsed = Number(event.ts) - Number(previous.ts);
    const windowSeconds = isLike ? LIKE_COMBO_WINDOW_SECONDS : GIFT_COMBO_WINDOW_SECONDS;
    if (elapsed < 0 || elapsed > windowSeconds) break;
    const combined = {
      ...previous,
      ...event,
      count: isLike
        ? Number(previous.count || 0) + Number(event.count || 0)
        : Number(event.count || previous.count || 1),
    };
    return [...events.slice(0, index), ...events.slice(index + 1), combined].slice(-MAX_EVENTS);
  }
  return [...events, event].slice(-MAX_EVENTS);
}

export function aggregateRoomEvents(events) {
  return events.reduce((combined, event) => appendRoomEvent(combined, event), []);
}
