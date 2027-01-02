import assert from "node:assert/strict";
import test from "node:test";
import { createICloudSyncStore } from "../supabase/functions/_shared/icloud-sync-store.mjs";

const row = (n) => ({
  id: `link-${n}`, local_kind: "atendimento", local_id: String(n), remote_url: `https://example.test/${n}`,
  local_fingerprint: "local", remote_fingerprint: "remote", version: 3,
});

function setup({ links = [row(0)], conflicts = [], fail = "" } = {}) {
  const calls = [];
  const client = {
    rpc(name, args) {
      calls.push({ name, args });
      if (name === "lmc_icloud_list_links" || name === "lmc_icloud_list_conflicts") {
        return { range: async (start, end) => ({
          data: (name === "lmc_icloud_list_links" ? links : conflicts).slice(start, end + 1),
          error: name === fail ? { message: "falha" } : null,
        }) };
      }
      return Promise.resolve(name === fail ? { error: { message: "falha" } } : { data: 4, error: null });
    },
  };
  return { calls, store: createICloudSyncStore({ client, tenantId: "tenant", calendarUrl: "calendar" }) };
}

test("consulta todas as páginas e associa conflitos aos vínculos corretos", async () => {
  const app = setup({ links: Array.from({ length: 501 }, (_, n) => row(n)), conflicts: [{ link_id: "link-500" }] });
  const links = await app.store.links();
  assert.equal(links.length, 501);
  assert.equal(links[0].localId, "atendimento:0");
  assert.equal(links[0].hasConflict, false);
  assert.equal(links[500].hasConflict, true);
  assert.equal(app.calls.filter((call) => call.name === "lmc_icloud_list_links").length, 2);
});

test("não prossegue com vínculo ausente ou falha na consulta de conflitos", async () => {
  await assert.rejects(setup({ conflicts: [{ link_id: "outro" }] }).store.links(), /inconsistentes/);
  await assert.rejects(setup({ conflicts: [{ link_id: "link-0" }, { link_id: "link-0" }] }).store.links(), /inconsistentes/);
  await assert.rejects(setup({ links: [{ ...row(0), local_id: undefined }] }).store.links(), /inconsistentes/);
  await assert.rejects(setup({ fail: "lmc_icloud_list_conflicts" }).store.links(), /consultar/);
});

test("grava versão esperada e registra exclusão como conflito", async () => {
  const app = setup();
  const [link] = await app.store.links();
  await app.store.saveLink({ link, expectedVersion: 3, localFingerprint: "a", remoteFingerprint: "b", etag: '"e"' });
  await app.store.recordConflict({ link, local: undefined, remote: { fingerprint: "b" }, reason: "deletion-conflict" });
  const update = app.calls.find((call) => call.name === "lmc_icloud_update_link");
  const conflict = app.calls.find((call) => call.name === "lmc_icloud_record_conflict");
  assert.equal(update.args.p_expected_version, 3);
  assert.equal(conflict.args.p_local_fingerprint, null);
  assert.equal(conflict.args.p_remote_fingerprint, "b");
  await assert.rejects(setup({ fail: "lmc_icloud_update_link" }).store.saveLink({
    link, expectedVersion: 3, localFingerprint: "a", remoteFingerprint: "b", etag: '"e"',
  }), /atualizar/);
});
