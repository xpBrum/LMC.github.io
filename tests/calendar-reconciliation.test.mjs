import assert from "node:assert/strict";
import test from "node:test";
import { reconcileCalendarEvent } from "../supabase/functions/_shared/calendar-reconciliation.mjs";

const ready = { localComplete: true, remoteComplete: true };
const base = { local: "original", remote: "original" };

test("new events are synchronized in the appropriate direction", () => {
  assert.equal(reconcileCalendarEvent({ ...ready, base: null, local: "new", remote: null }), "export");
  assert.equal(reconcileCalendarEvent({ ...ready, base: null, local: null, remote: "new" }), "import");
  assert.equal(reconcileCalendarEvent({ ...ready, base: null, local: "one", remote: "other" }), "conflict");
});

test("a change propagates only when the other copy is unchanged", () => {
  assert.equal(reconcileCalendarEvent({ ...ready, base, local: "edited", remote: "original" }), "export");
  assert.equal(reconcileCalendarEvent({ ...ready, base, local: "original", remote: "edited" }), "import");
  assert.equal(reconcileCalendarEvent({ ...ready, base, local: "original", remote: "original" }), "none");
});

test("simultaneous changes are preserved unless the copies converge", () => {
  assert.equal(reconcileCalendarEvent({ ...ready, base, local: "local", remote: "remote" }), "conflict");
  assert.equal(reconcileCalendarEvent({ ...ready, base, local: "same", remote: "same" }), "converged");
});

test("a deletion never deletes or recreates the remaining copy automatically", () => {
  assert.equal(reconcileCalendarEvent({ ...ready, base, local: null, remote: "original" }), "deletion-conflict");
  assert.equal(reconcileCalendarEvent({ ...ready, base, local: "edited", remote: null }), "deletion-conflict");
  assert.equal(reconcileCalendarEvent({ ...ready, base, local: null, remote: null }), "both-absent");
});

test("a failed or incomplete query cannot be mistaken for a deletion", () => {
  assert.equal(reconcileCalendarEvent({ ...ready, base, local: null, remote: "original", localComplete: false }), "unavailable");
  assert.equal(reconcileCalendarEvent({ ...ready, base, local: "original", remote: null, remoteComplete: false }), "unavailable");
  assert.throws(() => reconcileCalendarEvent({ base, local: null, remote: "original" }), TypeError);
});
