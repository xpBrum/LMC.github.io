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

test("vínculos são isolados, versionados e preservados ao desconectar", { skip: !PGlite }, async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create schema lmc_icloud_private;
      revoke all on schema lmc_icloud_private from public, anon, authenticated, service_role;
      create table public.tenants (id uuid primary key, active boolean not null default true);
      create table lmc_icloud_private.connections (tenant_id uuid primary key, calendar_url text not null);
    `);
    await db.exec(fs.readFileSync(path.join(__dirname, "..", "supabase", "migrations",
      "20270102010000_icloud_event_links.sql"), "utf8"));
    await db.exec(fs.readFileSync(path.join(__dirname, "..", "supabase", "migrations",
      "20270102030000_icloud_conflicts.sql"), "utf8"));
    const a = "00000000-0000-0000-0000-000000000001";
    const b = "00000000-0000-0000-0000-000000000002";
    const calendar = "https://p12-caldav.icloud.com/calendar/";
    const remote = `${calendar}one.ics`;
    await db.query("insert into public.tenants values ($1), ($2)", [a, b]);
    await db.query("insert into lmc_icloud_private.connections values ($1, $3), ($2, $3)", [a, b, calendar]);
    await db.exec("set role service_role");
    const create = (tenant, localId = "item", href = remote) => db.query(
      "select public.lmc_icloud_create_link($1,$2,'atendimento',$3,$4,'uid','old','old','etag') as id",
      [tenant, calendar, localId, href]);
    const list = (tenant, url = calendar) => db.query("select * from public.lmc_icloud_list_links($1,$2)", [tenant, url]);
    const update = (tenant, id, revision) => db.query(
      "select public.lmc_icloud_update_link($1,$2,$3,$4,'new','new','etag2') as version",
      [tenant, calendar, id, revision]);
    const id = (await create(a)).rows[0].id;
    await create(b);
    assert.equal((await list(a)).rows.length, 1);
    assert.equal((await list(b)).rows.length, 1);
    await assert.rejects(create(a), /duplicate key/i);
    await assert.rejects(create(a, "another"), /duplicate key/i);
    await assert.rejects(create(a, "another", `${calendar}two.ics`), /duplicate key/i);
    await assert.rejects(list(a, "https://p12-caldav.icloud.com/other/"), /not connected/i);
    assert.equal((await update(a, id, 0)).rows[0].version, 1);
    await assert.rejects(update(a, id, 0), /changed/i);
    await assert.rejects(update(b, id, 1), /changed/i);
    const conflict = (tenant, local) => db.query(
      "select public.lmc_icloud_record_conflict($1,$2,$3,1,'deletion-conflict',$4,'remote')",
      [tenant, calendar, id, local]);
    await assert.rejects(conflict(a, "local"), /invalid calendar conflict/i);
    await assert.rejects(conflict(b, null), /changed/i);
    await conflict(a, null);
    const conflicts = (tenant) => db.query("select * from public.lmc_icloud_list_conflicts($1,$2)", [tenant, calendar]);
    assert.equal((await conflicts(a)).rows[0].reason, "deletion-conflict");
    assert.equal((await conflicts(b)).rows.length, 0);
    await assert.rejects(update(a, id, 1), /requires resolution/i);
    for (const role of ["anon", "authenticated"]) {
      await db.exec(`set role ${role}`);
      await assert.rejects(list(a), /permission denied/i);
      await assert.rejects(conflicts(a), /permission denied/i);
      await assert.rejects(update(a, id, 1), /permission denied/i);
      await assert.rejects(db.query("select * from lmc_icloud_private.event_links"), /permission denied/i);
    }
    await db.exec("reset role");
    await db.query("delete from lmc_icloud_private.connections where tenant_id=$1", [a]);
    await db.exec("set role service_role");
    await assert.rejects(list(a), /not connected/i);
    await db.exec("reset role");
    assert.equal((await db.query("select count(*)::int as n from lmc_icloud_private.event_links where tenant_id=$1", [a])).rows[0].n, 1);
    await db.query("insert into lmc_icloud_private.connections values ($1,$2)", [a, calendar]);
    await db.exec("set role service_role");
    assert.equal((await list(a)).rows[0].version, 1);
    await db.exec("reset role");
    await db.query("delete from public.tenants where id=$1", [a]);
    assert.equal((await db.query("select count(*)::int as n from lmc_icloud_private.event_links where tenant_id=$1", [a])).rows[0].n, 0);
  } finally {
    await db.close();
  }
});
