const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");

function setup() {
  const elements = new Map();
  const alerts = [];
  let dialogOpen = false;
  let confirmed = true;
  let tenantDataError = null;
  let loadedTenant;
  let renderedData;
  let tenants = [];
  let hasSuperadminAccess = true;
  let profile = { role: "superadmin", home_tenant_id: "personal", active: true };

  function element(id) {
    if (!elements.has(id)) {
      elements.set(id, {
        id,
        innerHTML: "",
        classList: { add() {}, remove() {} },
        setAttribute() {},
        addEventListener(name, callback) {
          this[name] = callback;
          this.listenerCounts = this.listenerCounts || {};
          this.listenerCounts[name] = (this.listenerCounts[name] || 0) + 1;
        },
        remove() { elements.delete(id); },
        querySelectorAll() {
          this.buttons = [...this.innerHTML.matchAll(/data-tenant-id="([^"]+)"/g)].map((match) => ({
            dataset: { tenantId: match[1] },
            addEventListener(name, callback) { this[name] = callback; },
          }));
          return this.buttons;
        },
      });
    }
    return elements.get(id);
  }
  const main = { insertBefore(node) { elements.set(node.id, node); } };
  const document = {
    body: element("body"),
    getElementById: element,
    createElement: () => element("new-element"),
    querySelector: (selector) => selector === "main" ? main : dialogOpen ? {} : null,
  };
  // Unlike the helper above, the browser returns null for missing elements.
  document.getElementById = (id) => elements.get(id) || null;
  for (const id of ["lmc-auth-gate", "lmc-auth-bar", "lmc-company-avatar",
    "lmc-change-password", "lmc-settings", "lmc-logout", "lmc-select-tenant",
    "lmc-create-tenant", "lmc-retry-login", "lmc-admin-logout", "lmc-mfa-form",
    "lmc-mfa-qr", "lmc-mfa-error"]) element(id);
  const client = {
    rpc: async () => ({ data: hasSuperadminAccess, error: null }),
    auth: {
      onAuthStateChange() {},
      getSession: async () => ({ data: { session: { user: { id: "user" } } } }),
      mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: "aal2" }, error: null }) },
    },
    from(table) {
      const query = {
        select() { return this; },
        eq(key, value) { if (table === "tenant_data") loadedTenant = value; return this; },
        order: async () => ({ data: tenants, error: null }),
        maybeSingle: async () => ({ data: profile, error: null }),
        single: async () => ({
          data: { data: { clinic: {}, media: [], docs: [] } },
          error: tenantDataError,
        }),
      };
      return query;
    },
  };
  const window = {
    LMC_SUPABASE_CONFIG: { url: "example", anonKey: "example" },
    supabase: { createClient: () => client },
    LMCNotifications: { start() {}, stop() {} },
  };
  const context = vm.createContext({
    window, document, console, Response, alert: (message) => alerts.push(message),
    confirm: () => confirmed,
  });
  let source = fs.readFileSync(path.join(__dirname, "..", "auth.js"), "utf8");
  source = source.replace("  window.LMCAuth = {", `  window.testAuth = {
    switchTenant,
    getTenants: () => tenantList,
    getTenantId: () => tenantId,
    setSaveFailure: (error) => { saveFailure = error; },
    setSignOut: (handler) => { signOut = handler; }
  };
  window.LMCAuth = {`);
  vm.runInContext(source, context);
  return {
    window, elements, alerts, client,
    setTenants: (value) => { tenants = value; },
    setSuperadminAccess: (value) => { hasSuperadminAccess = value; },
    setProfile: (value) => { profile = value; },
    setDialogOpen: (value) => { dialogOpen = value; },
    setConfirmed: (value) => { confirmed = value; },
    setTenantDataError: (value) => { tenantDataError = value; },
    getLoadedTenant: () => loadedTenant,
    getRenderedData: () => renderedData,
    start: () => window.LMCAuth.start({
      render() {}, setData(data) { renderedData = data; }, getData: () => renderedData,
      openSettings() {},
    }),
  };
}

const personal = { id: "personal", name: "Laís de Araújo Mindas das Chagas", active: true };
const companyA = { id: "a", name: "Empresa A", active: true };
const companyB = { id: "b", name: "Empresa B", active: true };
const inactive = { id: "c", name: "Empresa C", active: false };
const tick = () => new Promise((resolve) => setImmediate(resolve));

test("superadmin abre empresa ativa e vê abas sem cadastro pessoal ou empresa desativada", async () => {
  const app = setup();
  app.setTenants([personal, companyA, companyB, inactive]);
  await app.start();
  const tabs = app.elements.get("lmc-company-tabs").innerHTML;
  assert.equal(app.getLoadedTenant(), "a");
  assert.equal(app.window.testAuth.getTenants().length, 3);
  assert.match(tabs, /Empresa A/);
  assert.match(tabs, /Empresa B/);
  assert.doesNotMatch(tabs, /Laís|Empresa C/);
  assert.match(tabs, /data-tenant-id="a" aria-pressed="true"/);
  assert.equal(app.getRenderedData().clinic !== undefined, true);
  const bar = app.elements.get("lmc-auth-bar").innerHTML;
  assert.doesNotMatch(bar, /lmc-change-password|lmc-settings|lmc-logout/);
  const html = fs.readFileSync(path.join(__dirname, "..", "LMC.html"), "utf8");
  assert.match(html, /id="lmc-notifications"[^>]*><\/div>\s*<button id="lmc-logout"[^>]*aria-label="Sair"/);
});

test("troca mantém empresa atual em cancelamento, formulário aberto ou erro de salvamento", async () => {
  const app = setup();
  app.setTenants([companyA, companyB]);
  await app.start();
  app.setConfirmed(false);
  app.window.testAuth.switchTenant("b");
  assert.equal(app.window.testAuth.getTenantId(), "a");
  app.setConfirmed(true);
  app.setDialogOpen(true);
  app.window.testAuth.switchTenant("b");
  assert.equal(app.window.testAuth.getTenantId(), "a");
  app.setDialogOpen(false);
  app.window.testAuth.setSaveFailure(new Error("falha"));
  app.elements.get("lmc-company-tabs").buttons[1].click();
  await tick();
  assert.equal(app.window.testAuth.getTenantId(), "a");
  assert.match(app.alerts.at(-1), /não foram salvas/);
  app.window.testAuth.setSaveFailure(undefined);
  app.window.testAuth.switchTenant("b");
  await tick();
  assert.equal(app.window.testAuth.getTenantId(), "b");
  assert.equal(app.elements.get("lmc-logout").listenerCounts.click, 1);
  let logouts = 0;
  app.window.testAuth.setSignOut(() => { logouts += 1; });
  app.elements.get("lmc-logout").click();
  assert.equal(logouts, 1);
  assert.match(app.elements.get("lmc-company-tabs").innerHTML, /data-tenant-id="b" aria-pressed="true"/);
});

test("empresa inicial válida é preservada e erro ao carregar outra mantém a atual", async () => {
  const app = setup();
  app.setProfile({ role: "superadmin", home_tenant_id: "b", active: true });
  app.setTenants([personal, companyA, companyB]);
  await app.start();
  assert.equal(app.window.testAuth.getTenantId(), "b");
  app.setTenantDataError(new Error("falha de conexão"));
  app.window.testAuth.switchTenant("a");
  await tick();
  assert.equal(app.window.testAuth.getTenantId(), "b");
  assert.match(app.alerts.at(-1), /falha de conexão/);
});

test("sem empresa ativa e sem espaço principal permanece na seleção", async () => {
  const app = setup();
  app.setProfile({ role: "superadmin", home_tenant_id: null, active: true });
  app.setTenants([personal, inactive]);
  await app.start();
  assert.equal(app.getLoadedTenant(), undefined);
  assert.match(app.elements.get("lmc-auth-gate").innerHTML, /Criar empresa/);
  assert.match(app.elements.get("lmc-auth-gate").innerHTML, /class="lmc-banner"[\s\S]*src="banner\.jpeg"/);
  assert.doesNotMatch(app.elements.get("lmc-auth-gate").innerHTML, /Laís/);
  assert.match(app.elements.get("lmc-auth-gate").innerHTML, /disabled/);
});

test("abre espaço principal anterior quando ele é o único espaço ativo", async () => {
  const app = setup();
  app.setTenants([personal, inactive]);
  await app.start();
  assert.equal(app.getLoadedTenant(), "personal");
  assert.equal(app.window.testAuth.getTenantId(), "personal");
  assert.equal(app.getRenderedData().clinic !== undefined, true);
  assert.doesNotMatch(app.elements.get("lmc-company-tabs").innerHTML, /Laís/);
});

test("não apresenta criação de empresa quando o espaço principal não está acessível", async () => {
  const app = setup();
  app.setTenants([]);
  await app.start();
  assert.equal(app.getLoadedTenant(), undefined);
  assert.match(app.elements.get("lmc-auth-gate").innerHTML, /espaço principal não foi encontrado/);
  assert.doesNotMatch(app.elements.get("lmc-auth-gate").innerHTML, /Criar empresa/);
});

test("não confunde empresas inacessíveis com lista vazia", async () => {
  const app = setup();
  app.setProfile({ role: "superadmin", home_tenant_id: null, active: true });
  app.setTenants([]);
  app.setSuperadminAccess(false);
  await app.start();
  assert.match(app.elements.get("lmc-auth-gate").innerHTML, /Não foi possível verificar o acesso às empresas/);
  assert.doesNotMatch(app.elements.get("lmc-auth-gate").innerHTML, /Criar empresa/);
});

test("conta sem espaço principal e sem empresas pode criar empresa", async () => {
  const app = setup();
  app.setProfile({ role: "superadmin", home_tenant_id: null, active: true });
  app.setTenants([]);
  await app.start();
  assert.match(app.elements.get("lmc-auth-gate").innerHTML, /Criar empresa/);
});

test("MFA exibe QR do Supabase, permite corrigir código e abre empresa após confirmação", async () => {
  const app = setup();
  app.setTenants([companyA]);
  const qr = "data:image/svg+xml;utf-8,<svg>qr</svg>";
  let attempts = 0;
  app.client.auth.mfa = {
    getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: "aal1" }, error: null }),
    listFactors: async () => ({ data: { totp: [] }, error: null }),
    enroll: async () => ({ data: { id: "factor", totp: { qr_code: qr, secret: "secret" } }, error: null }),
    challenge: async () => ({ data: { id: "challenge" }, error: null }),
    verify: async () => ({ error: ++attempts === 1 ? new Error("Código inválido") : null }),
  };
  const started = app.start();
  await tick();
  assert.equal(app.getLoadedTenant(), undefined);
  assert.equal(app.elements.get("lmc-mfa-qr").src, qr);
  const button = {};
  const form = app.elements.get("lmc-mfa-form");
  form.elements = { namedItem: () => ({ value: "123456" }) };
  form.querySelector = () => button;
  const event = { preventDefault() {}, currentTarget: form };
  await form.submit(event);
  assert.match(app.elements.get("lmc-mfa-error").textContent, /Código inválido/);
  assert.equal(button.disabled, false);
  assert.equal(app.getLoadedTenant(), undefined);
  await form.submit(event);
  await started;
  assert.equal(app.getLoadedTenant(), "a");
});
