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

test("credenciais iCloud são isoladas e removidas com a empresa", { skip: !PGlite }, async () => {
  const db = new PGlite();
  try {
    // O Vault é simulado: a criptografia pertence à extensão real do Supabase.
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create schema vault;
      create table public.tenants (id uuid primary key, active boolean not null default true);
      create table vault.secrets (id uuid primary key default gen_random_uuid(), secret text not null);
      create view vault.decrypted_secrets as select id, secret as decrypted_secret from vault.secrets;
      create function vault.create_secret(value text) returns uuid language sql as $$
        insert into vault.secrets (secret) values (value) returning id
      $$;
      create function vault.update_secret(secret_id uuid, value text) returns void language sql as $$
        update vault.secrets set secret = value where id = secret_id
      $$;
    `);
    const migration = fs.readFileSync(path.join(__dirname, "..", "supabase", "migrations",
      "20270101000000_icloud_credentials.sql"), "utf8");
    await db.exec(migration);
    for (const migrationName of ["20270102010000_icloud_event_links.sql", "20270102020000_icloud_sync_lock.sql"]) {
      await db.exec(fs.readFileSync(path.join(__dirname, "..", "supabase", "migrations", migrationName), "utf8"));
    }
    const a = "00000000-0000-0000-0000-000000000001";
    const b = "00000000-0000-0000-0000-000000000002";
    const url = "https://p12-caldav.icloud.com/calendar/";
    await db.query("insert into public.tenants (id) values ($1), ($2)", [a, b]);
    await db.exec("set role service_role");
    const save = (tenant, password, calendar = url) => db.query(
      "select public.lmc_icloud_save_connection($1, $2, $3, $4)", [tenant, " apple@example.test ", password, calendar]);
    const get = async (tenant) => (await db.query("select * from public.lmc_icloud_get_connection($1)", [tenant])).rows;
    await save(a, "first");
    await save(b, "other");
    await save(a, "updated");
    assert.deepEqual(await get(a), [{ apple_account: "apple@example.test", password: "updated", calendar_url: url }]);
    assert.equal((await get(b))[0].password, "other");
    const lock = (await db.query("select public.lmc_icloud_acquire_sync($1,$2) as token", [a, url])).rows[0].token;
    await assert.rejects(save(a, "changed while locked"), /in progress/i);
    await assert.rejects(db.query("select public.lmc_icloud_disconnect($1)", [a]), /in progress/i);
    assert.equal((await get(a))[0].password, "updated");
    await db.query("select public.lmc_icloud_release_sync($1,$2)", [a, lock]);
    await assert.rejects(save(a, "changed", "https://attacker.example/calendar"));
    assert.equal((await get(a))[0].password, "updated");
    for (const role of ["anon", "authenticated"]) {
      await db.exec(`set role ${role}`);
      await assert.rejects(db.query("select * from public.lmc_icloud_get_connection($1)", [a]), /permission denied/i);
      await assert.rejects(db.query("select * from public.lmc_icloud_connection_status($1)", [a]), /permission denied/i);
      await assert.rejects(save(a, "stolen"), /permission denied/i);
      await assert.rejects(db.query("select public.lmc_icloud_disconnect($1)", [a]), /permission denied/i);
      await assert.rejects(db.query("select * from lmc_icloud_private.connections"), /permission denied/i);
    }
    await db.exec("reset role");
    assert.equal((await db.query("select count(*)::int as n from vault.secrets")).rows[0].n, 2);
    await db.query("update public.tenants set active = false where id = $1", [a]);
    await db.exec("set role service_role");
    assert.deepEqual(await get(a), []);
    await assert.rejects(save(a, "changed"), /inactive/);
    await db.query("select public.lmc_icloud_disconnect($1)", [a]);
    await db.exec("reset role");
    assert.equal((await db.query("select count(*)::int as n from vault.secrets")).rows[0].n, 1);
    await db.query("delete from public.tenants where id = $1", [b]);
    assert.equal((await db.query("select count(*)::int as n from vault.secrets")).rows[0].n, 0);

    await db.query("update public.tenants set active = true where id = $1", [a]);
    await db.exec("set role service_role");
    await save(a, "missing");
    await db.exec("reset role");
    await db.exec("delete from vault.secrets");
    await db.exec("set role service_role");
    await assert.rejects(get(a), /credential is missing/i);
    await assert.rejects(save(a, "replacement"), /credential is missing/i);
  } finally {
    await db.close();
  }
});
