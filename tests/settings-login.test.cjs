const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");

function node() {
  return {
    attributes: {}, listeners: {}, children: [], hidden: false,
    setAttribute(name, value) { this.attributes[name] = value; },
    toggleAttribute(name, enabled) {
      if (enabled) this.attributes[name] = "";
      else delete this.attributes[name];
    },
    addEventListener(name, handler) { this.listeners[name] = handler; },
    append(...children) { this.children.push(...children); },
  };
}

function setup(role) {
  const gate = node();
  const view = node();
  view.childNodes = [node()];
  const bar = node();
  const password = Object.assign(node(), { type: "password", value: "exemplo" });
  const openEye = node();
  const closedEye = node();
  openEye.attributes.hidden = "";
  const toggle = node();
  toggle.querySelector = (selector) => selector === ".lmc-eye-open" ? openEye : closedEye;
  const form = node();
  const elements = {
    "lmc-auth-gate": gate, "lmc-auth-bar": bar, "lmc-password": password,
    "lmc-password-toggle": toggle, "lmc-login": form, "lmc-set-password": node(), view,
  };
  let section;
  function makeSection() {
    const result = node();
    const named = new Map();
    Object.defineProperty(result, "innerHTML", {
      set(html) {
        this.html = html;
        this.tabs = [...html.matchAll(/data-settings-tab="([^"]+)" aria-pressed="([^"]+)"/g)]
          .map((match) => Object.assign(node(), {
            dataset: { settingsTab: match[1] }, attributes: { "aria-pressed": match[2] },
          }));
        this.panels = [...html.matchAll(/data-settings-panel="([^"]+)"( hidden)?/g)]
          .map((match) => Object.assign(node(), {
            dataset: { settingsPanel: match[1] }, hidden: Boolean(match[2]),
          }));
      },
    });
    result.querySelectorAll = (selector) =>
      selector === "[data-settings-tab]" ? result.tabs : result.panels;
    result.querySelector = (selector) => {
      if (selector === '[data-settings-panel="links"]') {
        return result.panels.find((panel) => panel.dataset.settingsPanel === "links");
      }
      if (!named.has(selector)) named.set(selector, node());
      return named.get(selector);
    };
    section = result;
    return result;
  }
  const document = {
    body: { classList: { remove() {} } },
    getElementById: (id) => elements[id],
    createElement: (tag) => tag === "section" ? makeSection() : node(),
  };
  const window = {};
  const context = vm.createContext({ document, window, console, Response, alert() {}, confirm() {} });
  let source = fs.readFileSync(path.join(__dirname, "..", "auth.js"), "utf8");
  source = source.replace("  window.LMCAuth = {", `  window.testApi = {
    loginForm, renderSettings,
    configure: (role) => {
      profile = {role};
      tenantList = [{id: "a", name: "Empresa A", active: true}];
      tenantId = "a";
      app = {addCustomer() {}, openCompanyInfo() {}};
      client = {functions: {invoke: async () => ({error: {message: "teste"}})}};
    }
  };
  window.LMCAuth = {`);
  vm.runInContext(source, context);
  window.testApi.configure(role);
  return { api: window.testApi, gate, view, password, toggle, openEye, closedEye, getSection: () => section };
}

test("mostrar senha alterna tipo, ícone e acessibilidade sem alterar o valor", () => {
  const app = setup("admin");
  app.api.loginForm();
  assert.match(app.gate.innerHTML, /type="password"/);
  assert.match(app.gate.innerHTML, /type="submit">Enviar/);
  assert.doesNotMatch(app.gate.innerHTML, /banner\.jpeg/);
  assert.match(app.gate.innerHTML, /id="lmc-install-app"[^>]*type="button"/);
  app.toggle.listeners.click();
  assert.equal(app.password.type, "text");
  assert.equal(app.toggle.attributes["aria-label"], "Ocultar senha");
  assert.equal(app.toggle.attributes["aria-pressed"], "true");
  assert.equal("hidden" in app.openEye.attributes, false);
  assert.equal("hidden" in app.closedEye.attributes, true);
  app.toggle.listeners.click();
  assert.equal(app.password.type, "password");
  assert.equal(app.password.value, "exemplo");
  assert.equal(app.toggle.attributes["aria-label"], "Mostrar senha");
  assert.equal("hidden" in app.openEye.attributes, true);
  assert.equal("hidden" in app.closedEye.attributes, false);
});

test("abas de configurações mostram uma seção e mantêm a seleção ao renderizar", () => {
  const app = setup("superadmin");
  app.api.renderSettings();
  const section = app.getSection();
  assert.deepEqual(section.tabs.map((tab) => tab.dataset.settingsTab),
    ["clientes", "empresa", "nova-empresa", "novo-admin", "icloud", "acessos", "links"]);
  const selected = section.tabs.find((tab) => tab.dataset.settingsTab === "novo-admin");
  selected.listeners.click();
  assert.equal(selected.attributes["aria-pressed"], "true");
  assert.deepEqual(section.panels.filter((panel) => !panel.hidden).map((panel) => panel.dataset.settingsPanel), ["novo-admin"]);
  assert.equal(section.panels.find((panel) => panel.dataset.settingsPanel === "links").children.length, 1);
  app.api.renderSettings();
  assert.deepEqual(app.getSection().panels.filter((panel) => !panel.hidden).map((panel) => panel.dataset.settingsPanel), ["novo-admin"]);
});

test("administrador não vê opções exclusivas da superadmin", () => {
  const app = setup("admin");
  app.api.renderSettings();
  const section = app.getSection();
  assert.deepEqual(section.tabs.map((tab) => tab.dataset.settingsTab), ["clientes", "acessos", "links"]);
  assert.match(section.html, /data-settings-panel="acessos"[\s\S]*id="lmc-change-password"/);
  assert.doesNotMatch(section.html, /id="lmc-management-list"/);
  section.querySelector("#lmc-change-password").listeners.click();
  assert.match(app.gate.innerHTML, /Nova senha/);
});

test("superadmin encontra alteração de senha e gerenciamento na mesma aba", () => {
  const app = setup("superadmin");
  app.api.renderSettings();
  const html = app.getSection().html;
  assert.match(html, /data-settings-panel="acessos"[\s\S]*id="lmc-change-password"[\s\S]*id="lmc-management-list"/);
});
