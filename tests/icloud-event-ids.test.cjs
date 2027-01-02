const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

let PGlite;
try {
  ({ PGlite } = require("@electric-sql/pglite"));
} catch (error) {
  if (error.code !== "MODULE_NOT_FOUND") throw error;
}

test("IDs antigos são atribuídos sem alterar outras informações ou aceitar duplicatas",
  { skip: !PGlite }, async () => {
    const db = new PGlite();
    try {
      await db.exec(`
        create role anon;
        create role authenticated;
        create role service_role;
        create table public.tenants (id uuid primary key, active boolean not null default true);
        create table public.tenant_data (tenant_id uuid primary key, data jsonb not null, version integer not null default 0);
        create function public.bump_version() returns trigger language plpgsql as $$
        begin new.version := old.version + 1; return new; end $$;
        create trigger bump_version before update on public.tenant_data for each row execute function public.bump_version();
      `);
      await db.exec(fs.readFileSync(path.join(__dirname, "..", "supabase", "migrations",
        "20270102000000_icloud_event_ids.sql"), "utf8"));
      const tenant = "00000000-0000-0000-0000-000000000001";
      const initial = { events: [{ title: "Antigo" }, { id: "legacy-id", title: "Existente" }, { id: null }], other: [1, 2] };
      await db.query("insert into public.tenants values ($1)", [tenant]);
      await db.query("insert into public.tenant_data (tenant_id, data) values ($1, $2)", [tenant, JSON.stringify(initial)]);
      await db.exec("set role service_role");
      const assign = () => db.query("select * from public.lmc_icloud_assign_event_ids($1)", [tenant]);
      assert.deepEqual((await assign()).rows, [{ data_version: 1, assigned_count: 2 }]);
      assert.deepEqual((await assign()).rows, [{ data_version: 1, assigned_count: 0 }]);
      await db.exec("reset role");
      const saved = (await db.query("select data, version from public.tenant_data where tenant_id=$1", [tenant])).rows[0];
      assert.deepEqual(saved.data.other, initial.other);
      assert.equal(saved.data.events[0].title, "Antigo");
      assert.equal(saved.data.events[1].id, "legacy-id");
      assert.notEqual(saved.data.events[0].id, saved.data.events[2].id);
      assert.equal(saved.version, 1);
      const stale = await db.query("update public.tenant_data set data=$2 where tenant_id=$1 and version=$3 returning version",
        [tenant, JSON.stringify(initial), 0]);
      assert.equal(stale.rows.length, 0);
      await db.query("update public.tenant_data set data=$2 where tenant_id=$1",
        [tenant, JSON.stringify({ events: [{ id: "same" }, { id: "same" }] })]);
      await db.exec("set role service_role");
      await assert.rejects(assign(), /duplicate event identifier/i);
      await db.exec("set role authenticated");
      await assert.rejects(assign(), /permission denied/i);
      await db.exec("reset role");
      const duplicate = (await db.query("select data from public.tenant_data where tenant_id=$1", [tenant])).rows[0].data;
      assert.deepEqual(duplicate.events.map((event) => event.id), ["same", "same"]);
      await db.query("update public.tenant_data set data=$2 where tenant_id=$1",
        [tenant, JSON.stringify({ events: [{ id: 123 }] })]);
      await db.exec("set role service_role");
      await assert.rejects(assign(), /invalid event identifier/i);
    } finally {
      await db.close();
    }
  });
