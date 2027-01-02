import assert from "node:assert/strict";
import test from "node:test";
import { withICloudSyncLock } from "../supabase/functions/_shared/icloud-sync-lock.mjs";

const token = "00000000-0000-0000-0000-000000000001";

function setup(options = {}) {
  const calls = [];
  const client = {
    async rpc(name, args) {
      calls.push({ name, args });
      if (name === "lmc_icloud_acquire_sync") {
        return options.acquireError ? { error: options.acquireError } : { data: token, error: null };
      }
      return options.releaseError ? { error: options.releaseError } : { data: null, error: null };
    },
  };
  const run = (fn) => withICloudSyncLock({ client, tenantId: "tenant", calendarUrl: "calendar", run: fn });
  return { calls, run };
}

test("libera o bloqueio somente após execução concluída", async () => {
  const app = setup();
  assert.equal(await app.run(async () => "ok"), "ok");
  assert.deepEqual(app.calls.map((call) => call.name), ["lmc_icloud_acquire_sync", "lmc_icloud_release_sync"]);
  assert.equal(app.calls[1].args.p_token, token);
});

test("falhas de sincronização mantêm o bloqueio para verificação", async () => {
  const app = setup();
  await assert.rejects(app.run(async () => { throw new Error("versão alterada"); }), (error) =>
    /permanece bloqueada/.test(error.message) && error.cause.message === "versão alterada");
  assert.deepEqual(app.calls.map((call) => call.name), ["lmc_icloud_acquire_sync"]);
});

test("informa falhas ao adquirir ou liberar sem executar indevidamente", async () => {
  const blocked = setup({ acquireError: new Error("locked") });
  await assert.rejects(blocked.run(async () => assert.fail("não deve executar")), /não foi possível iniciar/i);
  const release = setup({ releaseError: new Error("network") });
  await assert.rejects(release.run(async () => "ok"), /não foi possível liberar/i);
});
