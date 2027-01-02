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

test("uma sincronização bloqueia concorrência e alterações de conexão ou empresa",
  { skip: !PGlite }, async () => {
    const db = new PGlite();
    try {
      await db.exec(`
        create role anon;
        create role authenticated;
        create role service_role;
        create schema lmc_icloud_private;
        create table public.tenants (id uuid primary key, active boolean not null default true);
        create table lmc_icloud_private.connections (tenant_id uuid primary key references public.tenants(id) on delete cascade, calendar_url text not null);
      `);
      for (const migration of ["20270102010000_icloud_event_links.sql", "20270102020000_icloud_sync_lock.sql"]) {
        await db.exec(fs.readFileSync(path.join(__dirname, "..", "supabase", "migrations", migration), "utf8"));
      }
      const a = "00000000-0000-0000-0000-000000000001";
      const b = "00000000-0000-0000-0000-000000000002";
      const url = "https://p12-caldav.icloud.com/calendar/";
      await db.query("insert into public.tenants values ($1), ($2)", [a, b]);
      await db.query("insert into lmc_icloud_private.connections values ($1,$3), ($2,$3)", [a, b, url]);
      await db.exec("set role service_role");
      const acquire = (tenant) => db.query("select public.lmc_icloud_acquire_sync($1,$2) as token", [tenant, url]);
      const release = (tenant, token) => db.query("select public.lmc_icloud_release_sync($1,$2)", [tenant, token]);
      const token = (await acquire(a)).rows[0].token;
      const other = (await acquire(b)).rows[0].token;
      await assert.rejects(acquire(a), /already in progress/i);
      await assert.rejects(release(a, other), /invalid/i);
      await db.exec("reset role");
      await assert.rejects(db.query("delete from lmc_icloud_private.connections where tenant_id=$1", [a]), /in progress/i);
      await assert.rejects(db.query("update lmc_icloud_private.connections set calendar_url=$2 where tenant_id=$1", [a, url]), /in progress/i);
      await assert.rejects(db.query("update public.tenants set active=false where id=$1", [a]), /in progress/i);
      await assert.rejects(db.query("delete from public.tenants where id=$1", [a]), /in progress/i);
      await db.exec("set role authenticated");
      await assert.rejects(release(a, token), /permission denied/i);
      await db.exec("set role service_role");
      await release(a, token);
      await release(b, other);
      await db.exec("reset role");
      await db.query("update public.tenants set active=false where id=$1", [a]);
      await db.query("delete from public.tenants where id=$1", [b]);
    } finally {
      await db.close();
    }
  });
