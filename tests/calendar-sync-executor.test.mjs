import assert from "node:assert/strict";
import test from "node:test";
import { executeLinkedCalendarSync } from "../supabase/functions/_shared/calendar-sync-executor.mjs";

function setup(localFingerprint = "old", remoteFingerprint = "old") {
  const calls = [];
  const snapshot = {
    localComplete: true, remoteComplete: true,
    links: [{ localId: "l", remoteId: "r", localFingerprint: "old", remoteFingerprint: "old", version: 3, hasConflict: false }],
    localItems: [{ id: "l", fingerprint: localFingerprint, version: 8, versionScope: "tenant-data", supported: true }],
    remoteItems: [{ id: "r", fingerprint: remoteFingerprint, etag: '"e1"', supported: true }],
  };
  const adapters = {
    withExclusiveLock: async (run) => { calls.push("lock"); try { return await run(); } finally { calls.push("unlock"); } },
    loadSnapshot: async () => snapshot,
    writeRemote: async (input) => { calls.push({ remote: input.expectedEtag }); return { fingerprint: input.local.fingerprint, etag: '"e2"' }; },
    writeLocal: async (input) => { calls.push({ local: input.expectedVersion }); return { fingerprint: input.remote.fingerprint, version: 9 }; },
    saveLink: async (input) => calls.push({ link: input.expectedVersion, local: input.localFingerprint, remote: input.remoteFingerprint, etag: input.etag }),
    recordConflict: async (input) => calls.push({ conflict: input.reason }),
  };
  return { calls, snapshot, adapters, run: () => executeLinkedCalendarSync(adapters) };
}

test("exporta e importa usando versões esperadas antes de confirmar o vínculo", async () => {
  const outgoing = setup("new", "old");
  assert.equal((await outgoing.run()).exported, 1);
  assert.deepEqual(outgoing.calls, ["lock", { remote: '"e1"' }, { link: 3, local: "new", remote: "new", etag: '"e2"' }, "unlock"]);
  const incoming = setup("old", "new");
  assert.equal((await incoming.run()).imported, 1);
  assert.deepEqual(incoming.calls, ["lock", { local: 8 }, { link: 3, local: "new", remote: "new", etag: '"e1"' }, "unlock"]);
});

test("conflitos, exclusões e formatos não suportados não alteram nenhuma cópia", async () => {
  for (const mode of ["conflict", "deletion-conflict", "unsupported"]) {
    const app = setup("local", "remote");
    if (mode === "deletion-conflict") app.snapshot.localItems = [];
    if (mode === "unsupported") app.snapshot.localItems[0].supported = false;
    assert.equal((await app.run()).conflicts, 1);
    assert.deepEqual(app.calls, ["lock", { conflict: mode }, "unlock"]);
  }
});

test("consultas incompletas e ausência de versão impedem alterações", async () => {
  const unavailable = setup();
  unavailable.snapshot.remoteComplete = false;
  await assert.rejects(unavailable.run(), /integralmente/);
  assert.deepEqual(unavailable.calls, ["lock", "unlock"]);
  const missing = setup("old", "new");
  delete missing.snapshot.localItems[0].version;
  await assert.rejects(missing.run(), /sem versão/);
  assert.deepEqual(missing.calls, ["lock", "unlock"]);
});

test("falhas de escrita ou confirmação não avançam o vínculo e são informadas", async () => {
  const stale = setup("new", "old");
  stale.adapters.writeRemote = async () => { throw new Error("ETag alterado"); };
  await assert.rejects(stale.run(), /ETag alterado/);
  assert.deepEqual(stale.calls, ["lock", "unlock"]);
  const unconfirmed = setup("old", "new");
  unconfirmed.adapters.writeLocal = async () => ({ fingerprint: "unexpected", version: 9 });
  await assert.rejects(unconfirmed.run(), /confirmar/);
  assert.deepEqual(unconfirmed.calls, ["lock", "unlock"]);
});

test("mudanças já convergentes atualizam o vínculo sem nova escrita", async () => {
  const app = setup("same", "same");
  assert.equal((await app.run()).converged, 1);
  assert.deepEqual(app.calls, ["lock", { link: 3, local: "same", remote: "same", etag: '"e1"' }, "unlock"]);
});

test("conflito persistido impede sincronização até resolução explícita", async () => {
  const app = setup("local", "old");
  app.snapshot.links[0].hasConflict = true;
  assert.equal((await app.run()).conflicts, 1);
  assert.deepEqual(app.calls, ["lock", "unlock"]);
  delete app.snapshot.links[0].hasConflict;
  await assert.rejects(app.run(), /estado do vínculo/);
});

test("importa eventos com versão compartilhada sem perder alterações anteriores", async () => {
  const app = setup("old", "new");
  app.snapshot.links.push({ localId: "l2", remoteId: "r2", localFingerprint: "old",
    remoteFingerprint: "old", version: 5, hasConflict: false });
  app.snapshot.localItems.push({ id: "l2", fingerprint: "old", version: 8, versionScope: "tenant-data", supported: true });
  app.snapshot.remoteItems.push({ id: "r2", fingerprint: "newer", etag: '"e3"', supported: true });
  app.adapters.writeLocal = async ({ remote, expectedVersion }) => {
    app.calls.push({ local: expectedVersion });
    return { fingerprint: remote.fingerprint, version: expectedVersion + 1 };
  };
  assert.equal((await app.run()).imported, 2);
  assert.deepEqual(app.calls.filter((call) => typeof call === "object" && "local" in call && !("link" in call)),
    [{ local: 8 }, { local: 9 }]);
  const inconsistent = setup("old", "new");
  inconsistent.snapshot.links.push({ ...app.snapshot.links[1] });
  inconsistent.snapshot.localItems.push({ ...app.snapshot.localItems[1], version: 9 });
  inconsistent.snapshot.remoteItems.push({ ...app.snapshot.remoteItems[1] });
  await assert.rejects(inconsistent.run(), /versões inconsistentes/i);
  assert.deepEqual(inconsistent.calls, ["lock", "unlock"]);
  const missing = setup("local", "old");
  missing.snapshot.links.push({ ...app.snapshot.links[1] });
  missing.snapshot.localItems.push({ ...app.snapshot.localItems[1], versionScope: undefined });
  missing.snapshot.remoteItems.push({ ...app.snapshot.remoteItems[1] });
  await assert.rejects(missing.run(), /sem versão/i);
  assert.deepEqual(missing.calls, ["lock", "unlock"]);
});
