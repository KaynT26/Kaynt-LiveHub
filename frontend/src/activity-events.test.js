import assert from "node:assert/strict";
import test from "node:test";
import { aggregateRoomEvents } from "./activity-events.js";

test("like bursts from one viewer update one event with an accumulated count", () => {
  const events = aggregateRoomEvents([
    { kind: "like", ts: 1, user: { id: "viewer-1" }, count: 2 },
    { kind: "comment", ts: 2, user: { id: "viewer-2" }, text: "hello" },
    { kind: "like", ts: 2.5, user: { id: "viewer-1" }, count: 3 },
  ]);

  assert.equal(events.length, 2);
  assert.deepEqual(events[1], {
    kind: "like", ts: 2.5, user: { id: "viewer-1" }, count: 5,
  });
});

test("gift streak updates replace the cumulative count in one event", () => {
  const base = { kind: "gift", key: "viewer-1-gift-42", user: { id: "viewer-1" } };
  const events = aggregateRoomEvents([
    { ...base, ts: 1, count: 10, streaking: true },
    { ...base, ts: 4, count: 11, streaking: true },
    { ...base, ts: 8, count: 12, streaking: false },
    { ...base, key: "viewer-1-gift-43", ts: 9, count: 1, streaking: false },
  ]);

  assert.equal(events.length, 2);
  assert.equal(events[0].count, 12);
  assert.equal(events[0].streaking, false);
  assert.equal(events[0].ts, 8);
  assert.equal(events[1].key, "viewer-1-gift-43");
});
