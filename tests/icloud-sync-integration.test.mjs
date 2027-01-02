import assert from "node:assert/strict";
import test from "node:test";
import { executeLinkedCalendarSync } from "../supabase/functions/_shared/calendar-sync-executor.mjs";
import { withICloudSyncLock } from "../supabase/functions/_shared/icloud-sync-lock.mjs";
import { createICloudSyncStore } from "../supabase/functions/_shared/icloud-sync-store.mjs";

test("sincronização de vínculo usa bloqueio, versões e mantém conflito persistente", async () => {
  const token = "00000000-0000-0000-0000-000000000001";
  const link = { id: "link", local_kind: "atendimento", local_id: "1", remote_url: "remote",
    local_fingerprint: "old", remote_fingerprint: "old", version: 0 };
  let local = { id: "atendimento:1", fingerprint: "new", version: 1, supported: true };
  let remote = { id: "remote", fingerprint: "old", etag: '"1"', supported: true };
  let conflict;
  let locked = false;
  const client = {
    rpc(name, args) {
      if (name === "lmc_icloud_list_links" || name === "lmc_icloud_list_conflicts") {
        return { range: async () => ({ data: name === "lmc_icloud_list_links" ? [{ ...link }] : conflict ? [conflict] : [], error: null }) };
      }
      if (name === "lmc_icloud_acquire_sync") {
        assert.equal(locked, false);
        locked = true;
        return Promise.resolve({ data: token, error: null });
      }
      if (name === "lmc_icloud_release_sync") {
        assert.equal(args.p_token, token);
        locked = false;
        return Promise.resolve({ data: null, error: null });
      }
      if (name === "lmc_icloud_update_link") {
        assert.equal(args.p_expected_version, link.version);
        link.local_fingerprint = args.p_local_fingerprint;
        link.remote_fingerprint = args.p_remote_fingerprint;
        return Promise.resolve({ data: ++link.version, error: null });
      }
      if (name === "lmc_icloud_record_conflict") {
        conflict = { link_id: args.p_link_id, reason: args.p_reason };
        return Promise.resolve({ data: null, error: null });
      }
      throw new Error(`Unexpected RPC: ${name}`);
    },
  };
  const store = createICloudSyncStore({ client, tenantId: "tenant", calendarUrl: "calendar" });
  let writes = 0;
  const sync = () => executeLinkedCalendarSync({
    withExclusiveLock: (run) => withICloudSyncLock({ client, tenantId: "tenant", calendarUrl: "calendar", run }),
    loadSnapshot: async () => ({ links: await store.links(), localItems: [local], remoteItems: [remote], localComplete: true, remoteComplete: true }),
    writeRemote: async ({ local: source, expectedEtag }) => {
      assert.equal(locked, true);
      assert.equal(expectedEtag, remote.etag);
      writes++;
      remote = { ...remote, fingerprint: source.fingerprint, etag: '"2"' };
      return remote;
    },
    writeLocal: async () => { throw new Error("Não deveria importar"); },
    saveLink: store.saveLink,
    recordConflict: store.recordConflict,
  });
  assert.equal((await sync()).exported, 1);
  assert.equal(link.version, 1);
  assert.equal(locked, false);
  local = { ...local, fingerprint: "local edit", version: 2 };
  remote = { ...remote, fingerprint: "remote edit", etag: '"3"' };
  assert.equal((await sync()).conflicts, 1);
  assert.equal(conflict.reason, "conflict");
  remote = { ...remote, fingerprint: "new" };
  assert.equal((await sync()).conflicts, 1);
  assert.equal(writes, 1);
  assert.equal(locked, false);
});
