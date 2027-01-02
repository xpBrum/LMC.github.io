import assert from "node:assert/strict";
import test from "node:test";
import { createICloudHandler } from "../supabase/functions/_shared/icloud-connection.mjs";

const tenantId = "00000000-0000-0000-0000-000000000001";
const calendarUrl = "https://p12-caldav.icloud.com/calendar/";

function setup(options = {}) {
  const calls = [];
  const logs = [];
  const profile = options.profile ?? { role: "superadmin", active: true, must_change_password: false };
  const admin = {
    from(table) {
      return {
        select() { return this; },
        eq() { return this; },
        async maybeSingle() {
          return { data: table === "profiles" ? profile : options.tenant ?? { id: tenantId, active: true }, error: null };
        },
      };
    },
    async rpc(method, args) {
      calls.push({ method, args });
      return { data: method === "lmc_icloud_connection_status" ? (options.status ?? []) : null, error: options.rpcError };
    },
  };
  const caller = { auth: { getUser: async () => ({ data: { user: options.user === false ? null : { id: "user" } } }) } };
  const handler = createICloudHandler({
    createClient: (_url, key) => key === "anon" ? caller : admin,
    connectICloud: async () => {
      if (options.discoveryFails) throw new Error("password must not be logged");
      return { calendars: async () => options.calendars ?? [{ url: calendarUrl, displayName: "Pessoal" }] };
    },
    DAVClient: class {},
    env: (name) => ({ SUPABASE_URL: "https://test.invalid", SUPABASE_ANON_KEY: "anon", SUPABASE_SERVICE_ROLE_KEY: "service" })[name],
    log: (message) => logs.push(message),
  });
  const request = (body, authorization = true) => handler(new Request("https://test.invalid", {
    method: "POST",
    headers: { "content-type": "application/json", ...(authorization ? { authorization: "Bearer token" } : {}) },
    body: JSON.stringify({ tenantId, ...body }),
  }));
  return { request, calls, logs };
}

test("somente superadmin ativa e autenticada pode gerenciar empresa ativa", async () => {
  assert.equal((await setup().request({ action: "status" }, false)).status, 401);
  assert.equal((await setup({ user: false }).request({ action: "status" })).status, 401);
  for (const profile of [
    { role: "admin", active: true }, { role: "superadmin", active: false },
    { role: "superadmin", active: true, must_change_password: true },
    { role: "superadmin", active: true },
  ]) {
    const app = setup({ profile });
    assert.equal((await app.request({ action: "status" })).status, 403);
    assert.equal(app.calls.length, 0);
  }
  assert.equal((await setup({ tenant: { id: tenantId, active: false } }).request({ action: "status" })).status, 403);
  assert.equal((await setup().request({ action: "status", tenantId: "invalid" })).status, 400);
});

test("conexão só salva agenda descoberta na conta informada", async () => {
  const app = setup();
  const credentials = { account: " apple@example.test ", password: "example" };
  const list = await app.request({ action: "discover", ...credentials });
  assert.deepEqual(await list.json(), { calendars: [{ url: calendarUrl, name: "Pessoal" }] });
  assert.equal(list.headers.get("cache-control"), "no-store");
  assert.equal((await app.request({ action: "connect", ...credentials, calendarUrl: "https://p12-caldav.icloud.com/other/" })).status, 400);
  assert.equal(app.calls.length, 0);
  assert.equal((await app.request({ action: "connect", ...credentials, calendarUrl })).status, 200);
  assert.deepEqual(app.calls, [{
    method: "lmc_icloud_save_connection",
    args: { p_tenant: tenantId, p_account: "apple@example.test", p_password: "example", p_calendar_url: calendarUrl },
  }]);
});

test("status não lê segredo e desconexão remove a conexão", async () => {
  const app = setup({ status: [{ apple_account: "apple@example.test", calendar_url: calendarUrl }] });
  const response = await app.request({ action: "status" });
  assert.deepEqual(await response.json(), { connection: { apple_account: "apple@example.test", calendar_url: calendarUrl } });
  assert.equal((await app.request({ action: "disconnect" })).status, 200);
  assert.deepEqual(app.calls.map((call) => call.method), ["lmc_icloud_connection_status", "lmc_icloud_disconnect"]);
});

test("falhas do provedor não retornam nem registram credenciais", async () => {
  const app = setup({ discoveryFails: true });
  const response = await app.request({ action: "discover", account: "apple@example.test", password: "password" });
  assert.equal(response.status, 502);
  assert.doesNotMatch(JSON.stringify(await response.json()), /password/);
  assert.doesNotMatch(JSON.stringify(app.logs), /password/);
  assert.equal(app.calls.length, 0);
});
