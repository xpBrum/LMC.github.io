const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.join(__dirname, "..");

test("front-end nao usa CDN do Supabase nem link externo de fonte", () => {
  const html = fs.readFileSync(path.join(root, "LMC.html"), "utf8");
  const css = fs.readFileSync(path.join(root, "identidade.css"), "utf8");
  assert.doesNotMatch(html, /cdn\.jsdelivr\.net\/npm\/@supabase/);
  assert.doesNotMatch(css, /fonts\.googleapis\.com|fonts\.gstatic\.com/);
  assert.match(html, /script src="vendor\/supabase\.js"/);
});

test("openFile aceita apenas tipos seguros e origens Supabase", () => {
  const html = fs.readFileSync(path.join(root, "LMC.html"), "utf8");
  assert.match(html, /allowedMediaTypes=new Set\(\['image\/png','image\/jpeg','image\/webp','video\/mp4','application\/pdf'\]\)/);
  assert.match(html, /frame-src 'none'/);
  assert.match(html, /object-src 'none'/);
  assert.doesNotMatch(html, /<iframe src="\$\{url\}"/);
});

test("URLs assinadas usam vida curta e sessao usa PKCE", () => {
  const auth = fs.readFileSync(path.join(root, "auth.js"), "utf8");
  assert.doesNotMatch(auth, /604800/);
  assert.match(auth, /createSignedUrl\(path, 900\)/);
  assert.match(auth, /flowType: "pkce"/);
});

test("a galeria escapa URLs de midia e nao usa src cru", () => {
  const html = fs.readFileSync(path.join(root, "LMC.html"), "utf8");
  assert.match(html, /safeMediaUrl\(x\.data\)/);
  assert.doesNotMatch(html, /src="\$\{x\.data\}"/);
});

test("banco protege JSON, versao e audit log", () => {
  const migration = fs.readFileSync(path.join(root, "supabase", "migrations", "20261221_seguranca.sql"), "utf8");
  assert.match(migration, /pg_column_size\(new\.data\) > 5 \* 1024 \* 1024/);
  assert.match(migration, /allowed_mime_types/);
  assert.match(migration, /lmc_bump_tenant_data/);
  assert.match(migration, /create table if not exists public\.audit_log/);
});

test("Edge Function restringe CORS e exclui Storage paginado", () => {
  const edge = fs.readFileSync(path.join(root, "supabase", "functions", "create-client", "index.ts"), "utf8");
  assert.match(edge, /https:\/\/lmc\.app\.br/);
  assert.doesNotMatch(edge, /Access-Control-Allow-Origin": "\*"/);
  assert.match(edge, /list\(tenantId, \{ limit: 100/);
  assert.match(edge, /callerClient\.auth\.getUser\(\)/);
  assert.match(edge, /callerProfile\?\.role !== "superadmin" \|\| !callerProfile\.active/);
});

test("login por senha preserva perfil ativo e expiração de senha temporária", () => {
  const migration = fs.readFileSync(path.join(root, "supabase", "migrations", "20261221203300_remover_mfa.sql"), "utf8");
  const schema = fs.readFileSync(path.join(root, "supabase", "schema.sql"), "utf8");
  assert.match(migration, /role = 'superadmin'\s+and active/);
  assert.doesNotMatch(migration, /auth\.jwt\(\)|aal2/);
  assert.match(schema, /temp_password_expires_at > now\(\)/);
});
