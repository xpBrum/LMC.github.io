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
  let agendaData = {};
  const agendaRequests = [];
  let loadedTenant;
  let renderedData;
  let tenants = [];
  let hasSuperadminAccess = true;
  let profile = { role: "superadmin", home_tenant_id: "personal", active: true };
  let home = false;

  function element(id) {
    if (!elements.has(id)) {
      elements.set(id, {
        id,
        _innerHTML: "",
        get innerHTML() { return this._innerHTML; },
        set innerHTML(value) {
          this._innerHTML = value;
          const button = (tenantId) => ({
            dataset: { tenantId }, attributes: {},
            classList: { toggle(_name, active) { this.active = active; } },
            setAttribute(name, value) { this.attributes[name] = value; },
            addEventListener(name, callback) { this[name] = callback; },
          });
          this.homeButton = value.includes("data-home") ? button() : null;
          this.buttons = [...value.matchAll(/data-tenant-id="([^"]+)"/g)].map((match) => button(match[1]));
        },
        classList: { add() {}, remove() {} },
        setAttribute() {},
        addEventListener(name, callback) {
          this[name] = callback;
          this.listenerCounts = this.listenerCounts || {};
          this.listenerCounts[name] = (this.listenerCounts[name] || 0) + 1;
        },
        remove() { elements.delete(id); },
        querySelector(selector) { return selector === "[data-home]" ? this.homeButton : null; },
        querySelectorAll() { return this.buttons || []; },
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
    "lmc-create-tenant", "lmc-retry-login", "lmc-admin-logout"]) element(id);
  const client = {
    rpc: async () => ({ data: hasSuperadminAccess, error: null }),
    auth: {
      onAuthStateChange() {},
      getSession: async () => ({ data: { session: { user: { id: "user" } } } }),
    },
    from(table) {
      let selection;
      let tenant;
      const query = {
        select(value) { selection = value; return this; },
        eq(key, value) { if (table === "tenant_data") { loadedTenant = value; tenant = value; } return this; },
        order: async () => ({ data: tenants, error: null }),
        maybeSingle: async () => ({
          data: table === "profiles" ? profile : tenants.find((item) => item.id === profile.tenant_id),
          error: null,
        }),
        single: async () => {
          if (selection === "events:data->events") {
            agendaRequests.push(tenant);
            return { data: { events: agendaData[tenant] || [] }, error: tenantDataError };
          }
          return { data: { data: { clinic: {}, media: [], docs: [] } }, error: tenantDataError };
        },
      };
      return query;
    },
  };
  const window = {
    LMC_SUPABASE_CONFIG: { url: "example", anonKey: "example" },
    supabase: { createClient: () => client },
    LMCNotifications: { start() {}, stop() {} },
    LMCPush: { async beforeSignOut() {} },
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
    window, elements, alerts,
    setTenants: (value) => { tenants = value; },
    setSuperadminAccess: (value) => { hasSuperadminAccess = value; },
    setProfile: (value) => { profile = value; },
    setDialogOpen: (value) => { dialogOpen = value; },
    setConfirmed: (value) => { confirmed = value; },
    setTenantDataError: (value) => { tenantDataError = value; },
    setAgendaData: (value) => { agendaData = value; },
    agendaRequests,
    getLoadedTenant: () => loadedTenant,
    getRenderedData: () => renderedData,
    start: () => window.LMCAuth.start({
      render() {}, setData(data) { renderedData = data; }, getData: () => renderedData,
      openHome() { home = true; window.LMCAuth.syncCompanyTabs(); },
      openWorkspace() { home = false; window.LMCAuth.syncCompanyTabs(); },
      isHome: () => home,
      openSettings() {},
    }),
  };
}

const personal = { id: "personal", name: "Laís de Araújo Mindas das Chagas", active: true };
const companyA = { id: "a", name: "Empresa A", active: true };
const companyB = { id: "b", name: "Empresa B", active: true };
const inactive = { id: "c", name: "Empresa C", active: false };
const tick = () => new Promise((resolve) => setImmediate(resolve));

test("agenda consolidada busca somente eventos das outras empresas ativas e informa falhas", async () => {
  const app = setup();
  await assert.rejects(app.window.LMCAuth.loadAgendaCompanies(), /apenas para a superadmin/);
  app.setTenants([personal, companyA, companyB, inactive]);
  app.setAgendaData({ b: [{ client: "Cliente B" }] });
  await app.start();
  const result = await app.window.LMCAuth.loadAgendaCompanies();
  assert.deepEqual(app.agendaRequests, ["b"]);
  assert.equal(result.length, 2);
  assert.equal(result[0].events, null);
  assert.equal(result[1].events[0].client, "Cliente B");
  app.setTenantDataError(new Error("conexão indisponível"));
  await assert.rejects(app.window.LMCAuth.loadAgendaCompanies(), /Empresa B: conexão indisponível/);
});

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
  assert.equal(app.elements.get("lmc-company-tabs").homeButton.attributes["aria-pressed"], "true");
  assert.equal(app.elements.get("lmc-company-tabs").buttons[0].attributes["aria-pressed"], "false");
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
  assert.equal(app.elements.get("lmc-company-tabs").buttons[1].attributes["aria-pressed"], "true");
});

test("início é exclusivo da superadmin e permite retornar à empresa atual sem troca", async () => {
  const app = setup();
  app.setTenants([companyA, companyB]);
  await app.start();
  const tabs = app.elements.get("lmc-company-tabs");
  assert.equal(tabs.homeButton.attributes["aria-pressed"], "true");
  app.setDialogOpen(true);
  tabs.buttons[0].click();
  assert.equal(tabs.homeButton.attributes["aria-pressed"], "true");
  app.setDialogOpen(false);
  tabs.buttons[0].click();
  assert.equal(tabs.buttons[0].attributes["aria-pressed"], "true");
  tabs.homeButton.click();
  assert.equal(tabs.homeButton.attributes["aria-pressed"], "true");
  assert.equal(app.getLoadedTenant(), "a");
});

test("administrador não recebe a aba de início", async () => {
  const app = setup();
  app.setProfile({ role: "admin", tenant_id: "a", active: true });
  app.setTenants([companyA]);
  await app.start();
  assert.equal(app.getLoadedTenant(), "a");
  assert.equal(app.elements.has("lmc-company-tabs"), false);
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

test("superadmin abre empresa com a sessão de e-mail e senha, sem segundo fator", async () => {
  const app = setup();
  app.setTenants([companyA]);
  await app.start();
  assert.equal(app.getLoadedTenant(), "a");
});
