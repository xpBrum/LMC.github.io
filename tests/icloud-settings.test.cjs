const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function node() {
  return {
    listeners: {}, children: [], value: "", textContent: "", disabled: false,
    addEventListener(name, callback) { this.listeners[name] = callback; },
    replaceChildren() { this.children = []; this.value = ""; },
    append(child) { this.children.push(child); if (this.children.length === 1) this.value = child.value; },
  };
}

function setup(invoke) {
  const account = node();
  const password = node();
  const calendar = node();
  const form = node();
  form.elements = { namedItem: (name) => ({ account, password, calendar })[name] };
  const elements = {
    "#lmc-icloud-form": form, "#lmc-icloud-discover": node(), "#lmc-icloud-connect": node(),
    "#lmc-icloud-disconnect": node(), "#lmc-icloud-connection": node(), "#lmc-icloud-message": node(),
  };
  const section = { isConnected: true, querySelector: (selector) => elements[selector] };
  const window = { confirm: () => true };
  const document = { createElement: () => node() };
  const context = vm.createContext({ window, document, Response });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "icloud-settings.js"), "utf8"), context);
  let tenant = "empresa";
  window.LMCICloudSettings.mount(section, {
    client: { functions: { invoke } }, tenantId: tenant, currentTenantId: () => tenant,
  });
  return { elements, account, password, calendar, form, switchTenant: () => { tenant = "outra"; } };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

test("interface descobre e salva agenda sem conservar a senha", async () => {
  const calls = [];
  const app = setup(async (_name, { body }) => {
    calls.push(body);
    if (body.action === "discover") return { data: { calendars: [{ url: "https://apple.test/", name: "<agenda>" }] } };
    if (body.action === "status") return { data: { connection: calls.some((call) => call.action === "connect")
      ? { apple_account: "apple@example.test" } : null } };
    return { data: { success: true } };
  });
  await settle();
  app.account.value = "apple@example.test";
  app.password.value = "senha";
  app.elements["#lmc-icloud-discover"].listeners.click();
  await settle();
  assert.equal(app.calendar.children[0].textContent, "<agenda>");
  assert.equal(app.elements["#lmc-icloud-connect"].disabled, false);
  app.form.listeners.submit({ preventDefault() {} });
  await settle();
  assert.equal(app.password.value, "");
  assert.equal(app.calendar.children.length, 0);
  assert.equal(app.elements["#lmc-icloud-connect"].disabled, true);
  assert.match(app.elements["#lmc-icloud-message"].textContent, /sincronização ainda não está disponível/);
  assert.equal(calls.find((call) => call.action === "connect").tenantId, "empresa");
});

test("alterar credenciais invalida a seleção e erros ficam visíveis", async () => {
  const app = setup(async (_name, { body }) => {
    if (body.action === "discover") return { data: { calendars: [{ url: "x", name: "Agenda" }] } };
    if (body.action === "status") return { data: { connection: null } };
    return { error: { message: "falha" } };
  });
  await settle();
  app.elements["#lmc-icloud-discover"].listeners.click();
  await settle();
  app.password.listeners.input();
  assert.equal(app.elements["#lmc-icloud-connect"].disabled, true);
  app.elements["#lmc-icloud-discover"].listeners.click();
  await settle();
  app.form.listeners.submit({ preventDefault() {} });
  await settle();
  assert.match(app.elements["#lmc-icloud-message"].textContent, /falha/);
});

test("resposta antiga não altera a interface depois da troca de empresa", async () => {
  let finish;
  const app = setup(async (_name, { body }) => body.action === "status"
    ? { data: { connection: null } }
    : new Promise((resolve) => { finish = resolve; }));
  await settle();
  app.elements["#lmc-icloud-discover"].listeners.click();
  app.switchTenant();
  finish({ data: { calendars: [{ url: "x", name: "Outra empresa" }] } });
  await settle();
  assert.equal(app.calendar.children.length, 0);
});
