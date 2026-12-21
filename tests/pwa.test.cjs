const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.join(__dirname, "..");

function worker() {
  const handlers = {};
  const added = [];
  const deleted = [];
  const fetchOptions = [];
  let response = { source: "network" };
  let networkError = false;
  const offline = { source: "offline" };
  const scope = "https://example.test/app/";
  const current = `lmc-offline:${scope}:v1`;
  const caches = {
    async open(name) {
      assert.equal(name, current);
      return {
        async add(url) { added.push(url); },
        async match(url) {
          assert.equal(url, `${scope}offline.html`);
          return offline;
        },
      };
    },
    async keys() {
      return [current, `lmc-offline:${scope}:v0`, "lmc-offline:https://example.test/outro/:v0", "unrelated"];
    },
    async delete(name) { deleted.push(name); },
  };
  const self = {
    registration: { scope },
    location: { origin: "https://example.test" },
    clients: { async claim() {} },
    addEventListener(name, callback) { handlers[name] = callback; },
  };
  const context = vm.createContext({
    self, caches, URL, Response,
    fetch: async (_request, options) => {
      fetchOptions.push(options);
      if (networkError) throw new Error("offline");
      return response;
    },
  });
  vm.runInContext(fs.readFileSync(path.join(root, "sw.js"), "utf8"), context);
  return {
    handlers, added, deleted, offline, response, fetchOptions,
    setOffline(value) { networkError = value; },
  };
}

function installer() {
  const windowEvents = {};
  const documentEvents = {};
  const errors = [];
  class Element {
    closest(selector) { return selector === "#lmc-install-app" ? this : null; }
  }
  const button = new Element();
  button.hidden = false;
  button.disabled = false;
  const help = { hidden: true, textContent: "" };
  const document = {
    addEventListener(name, callback) { documentEvents[name] = callback; },
    getElementById(id) { return id === "lmc-install-app" ? button : id === "lmc-install-help" ? help : null; },
  };
  const window = { addEventListener(name, callback) { windowEvents[name] = callback; } };
  const context = vm.createContext({
    window, document, Element, navigator: {},
    console: { error(...args) { errors.push(args); } },
  });
  vm.runInContext(fs.readFileSync(path.join(root, "pwa.js"), "utf8"), context);
  return { windowEvents, documentEvents, button, help, errors };
}

test("manifesto e ícones funcionam em instalação na raiz e em subdiretório", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.webmanifest"), "utf8"));
  for (const base of ["https://example.test/", "https://example.test/app/"]) {
    const url = new URL("manifest.webmanifest", base);
    assert.equal(new URL(manifest.start_url, url).href, `${base}LMC.html`);
    assert.equal(new URL(manifest.scope, url).href, base);
    for (const icon of manifest.icons) {
      const size = Number(icon.sizes.split("x")[0]);
      const data = fs.readFileSync(path.join(root, path.basename(new URL(icon.src, url).pathname)));
      assert.equal(data.readUInt32BE(16), size);
      assert.equal(data.readUInt32BE(20), size);
      assert.equal(data.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    }
  }
});

test("service worker armazena somente o aviso offline e limpa apenas versões do próprio escopo", async () => {
  const instance = worker();
  let task;
  instance.handlers.install({ waitUntil(promise) { task = promise; } });
  await task;
  assert.deepEqual(instance.added, ["https://example.test/app/offline.html"]);
  instance.handlers.activate({ waitUntil(promise) { task = promise; } });
  await task;
  assert.deepEqual(instance.deleted, ["lmc-offline:https://example.test/app/:v0"]);
});

test("navegação usa rede e recorre ao aviso offline sem interceptar dados ou arquivos", async () => {
  const instance = worker();
  let result;
  const event = {
    request: { mode: "navigate", url: "https://example.test/app/LMC.html" },
    respondWith(promise) { result = promise; },
  };
  instance.handlers.fetch(event);
  assert.equal(await result, instance.response);
  assert.equal(instance.fetchOptions[0].cache, "no-store");
  instance.setOffline(true);
  instance.handlers.fetch(event);
  assert.equal(await result, instance.offline);
  for (const request of [
    { mode: "cors", url: "https://example.test/app/LMC.html" },
    { mode: "cors", url: "https://supabase.test/rest/v1/tenant_data" },
    { mode: "navigate", url: "https://other.test/" },
  ]) {
    let intercepted = false;
    instance.handlers.fetch({ request, respondWith() { intercepted = true; } });
    assert.equal(intercepted, false);
  }
});

test("botão usa o diálogo nativo e reage à instalação", async () => {
  const app = installer();
  let prevented = false;
  let prompts = 0;
  app.windowEvents.beforeinstallprompt({
    preventDefault() { prevented = true; },
    async prompt() { prompts += 1; return { outcome: "accepted" }; },
  });
  await app.documentEvents.click({ target: app.button });
  assert.equal(prevented, true);
  assert.equal(prompts, 1);
  assert.equal(app.button.disabled, false);
  app.windowEvents.appinstalled();
  assert.equal(app.button.hidden, true);
  assert.match(app.help.textContent, /instalado/);
});

test("sem diálogo nativo ou após cancelamento, apresenta instruções para celular e computador", async () => {
  const app = installer();
  await app.documentEvents.click({ target: app.button });
  assert.equal(app.help.hidden, false);
  assert.match(app.help.textContent, /computador/);
  assert.match(app.help.textContent, /Android/);
  assert.match(app.help.textContent, /iPhone/);
  app.windowEvents.beforeinstallprompt({
    preventDefault() {},
    async prompt() { return { outcome: "dismissed" }; },
  });
  await app.documentEvents.click({ target: app.button });
  assert.match(app.help.textContent, /cancelada/);
  assert.equal(app.button.disabled, false);
});

test("falha ao abrir diálogo é registrada e mantém instruções disponíveis", async () => {
  const app = installer();
  app.windowEvents.beforeinstallprompt({
    preventDefault() {},
    async prompt() { throw new Error("falha"); },
  });
  await app.documentEvents.click({ target: app.button });
  assert.equal(app.errors.length, 1);
  assert.equal(app.help.hidden, false);
  assert.match(app.help.textContent, /Android/);
  assert.equal(app.button.disabled, false);
});
