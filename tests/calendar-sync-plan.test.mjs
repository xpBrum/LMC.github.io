import assert from "node:assert/strict";
import test from "node:test";
import { planCalendarSync } from "../supabase/functions/_shared/calendar-sync-plan.mjs";

const item = (id, fingerprint, supported = true) => ({ id, fingerprint, supported });
const link = { localId: "local", remoteId: "remote", localFingerprint: "old", remoteFingerprint: "old" };
const ready = { localComplete: true, remoteComplete: true };

test("planeja alterações em cada direção e mantém exclusões como conflito", () => {
  const cases = [
    [item("local", "new"), item("remote", "old"), "export"],
    [item("local", "old"), item("remote", "new"), "import"],
    [item("local", "a"), item("remote", "b"), "conflict"],
    [null, item("remote", "old"), "deletion-conflict"],
    [item("local", "old"), null, "deletion-conflict"],
    [item("local", "new", false), item("remote", "old"), "unsupported"],
  ];
  for (const [local, remote, action] of cases) {
    const plan = planCalendarSync({ ...ready, links: [link], localItems: local ? [local] : [], remoteItems: remote ? [remote] : [] });
    assert.equal(plan.linked[0].action, action);
  }
});

test("identifica registros sem vínculo sem criar cópias automaticamente", () => {
  const plan = planCalendarSync({ ...ready, links: [link],
    localItems: [item("local", "old"), item("new-local", "new")],
    remoteItems: [item("remote", "old"), item("new-remote", "new")] });
  assert.deepEqual(plan.unlinkedLocal, ["new-local"]);
  assert.deepEqual(plan.unlinkedRemote, ["new-remote"]);
});

test("não planeja operações para consulta incompleta ou identificadores ambíguos", () => {
  const unavailable = planCalendarSync({ ...ready, remoteComplete: false });
  assert.deepEqual(unavailable, { available: false, linked: [], unlinkedLocal: [], unlinkedRemote: [] });
  assert.throws(() => planCalendarSync({ ...ready, links: [link, link], localItems: [], remoteItems: [] }), /duplicate/);
  assert.throws(() => planCalendarSync({ ...ready, links: [], localItems: [item("x", "a"), item("x", "b")], remoteItems: [] }), /duplicate/);
  assert.throws(() => planCalendarSync({ ...ready, links: [{ ...link, remoteFingerprint: "" }], localItems: [], remoteItems: [] }), /fingerprints/);
});
