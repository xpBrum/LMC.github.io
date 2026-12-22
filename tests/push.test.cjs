const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.join(__dirname, "..");

function setupPush(neverReady = false) {
  const control = {
    children: [],
    replaceChildren() { this.children = []; },
    append(element) { this.children.push(element); },
  };
  const document = {
    getElementById: () => control,
    createElement: () => ({
      addEventListener(_name, callback) { this.click = callback; },
      setAttribute() {},
    }),
  };
  let subscription = null;
  let stored = false;
  let permission = "granted";
  let insertError = null;
  let unsubscribed = 0;
  const makeSubscription = () => ({
    endpoint: "https://fcm.googleapis.com/test",
    toJSON() { return { endpoint: this.endpoint, keys: { p256dh: "key", auth: "auth" } }; },
    async unsubscribe() { subscription = null; unsubscribed++; return true; },
  });
  const registration = {
    pushManager: {
      async getSubscription() { return subscription; },
      async subscribe() { subscription = makeSubscription(); return subscription; },
    },
  };
  const query = {
    select() { return this; },
    eq() { return this; },
    async maybeSingle() { return { data: stored ? { id: "id" } : null, error: null }; },
    async insert() { if (insertError) return { error: insertError }; stored = true; return { error: null }; },
    delete() { stored = false; return this; },
    then(resolve, reject) { return Promise.resolve({ error: null }).then(resolve, reject); },
  };
  const client = {
    from() { return query; },
    async rpc() { return { data: "AQID", error: null }; },
  };
  const Notification = { async requestPermission() { return permission; } };
  const window = { PushManager() {}, Notification };
  vm.runInNewContext(fs.readFileSync(path.join(root, "push.js"), "utf8"), {
    window, document, navigator: { serviceWorker: {
      ready: neverReady ? new Promise(() => {}) : Promise.resolve(registration),
    } },
    Notification, Uint8Array, atob: (value) => Buffer.from(value, "base64").toString("binary"),
    setTimeout: neverReady ? (callback) => { queueMicrotask(callback); return 1; } : setTimeout,
    clearTimeout,
    console: { error() {} },
  });
  return {
    push: window.LMCPush, client, control,
    setPermission: (value) => { permission = value; },
    setInsertError: (value) => { insertError = value; },
    get stored() { return stored; },
    get unsubscribed() { return unsubscribed; },
    button: () => control.children.find((element) => element.click),
  };
}

test("ativação é voluntária e a saída remove a inscrição deste dispositivo", async () => {
  const app = setupPush();
  await app.push.start(app.client, "user");
  assert.equal(app.stored, false);
  await app.button().click();
  assert.equal(app.stored, true);
  assert.match(app.button().textContent, /Desativar/);
  const testButton = app.control.children.find((element) => /Enviar notificação de teste/.test(element.textContent));
  await testButton.click();
  assert.match(app.control.children.at(-1).textContent, /Teste solicitado/);
  await app.push.beforeSignOut();
  assert.equal(app.stored, false);
  assert.equal(app.unsubscribed, 1);
});

test("permissão negada não cria inscrição e erro de cadastro cancela a inscrição local", async () => {
  const app = setupPush();
  await app.push.start(app.client, "user");
  app.setPermission("denied");
  await app.button().click();
  assert.equal(app.stored, false);
  assert.match(app.control.children.at(-1).textContent, /Permissão não concedida/);
  app.setPermission("granted");
  app.setInsertError(new Error("falha no servidor"));
  await app.button().click();
  assert.equal(app.stored, false);
  assert.equal(app.unsubscribed, 1);
  assert.match(app.control.children.at(-1).textContent, /falha no servidor/);
});

test("falha ao iniciar o service worker não bloqueia a saída indefinidamente", async () => {
  const app = setupPush(true);
  await app.push.start(app.client, "user");
  assert.match(app.control.children.at(-1).textContent, /não ficou pronto/);
  await app.push.beforeSignOut();
});

test("push mostra mensagem genérica e abre apenas a plataforma", async () => {
  const handlers = {};
  const shown = [];
  const opened = [];
  const self = {
    registration: {
      scope: "https://example.test/app/",
      async showNotification(title, options) { shown.push({ title, options }); },
    },
    location: { origin: "https://example.test" },
    clients: {
      async matchAll() { return []; },
      async openWindow(url) { opened.push(url); },
    },
    addEventListener(name, callback) { handlers[name] = callback; },
  };
  vm.runInNewContext(fs.readFileSync(path.join(root, "sw.js"), "utf8"), {
    self, URL, console, caches: {}, Response,
  });
  let task;
  handlers.push({ data: { json: () => ({ kind: "reminder", name: "Dado pessoal" }) }, waitUntil(p) { task = p; } });
  await task;
  assert.match(shown[0].options.body, /30 minutos/);
  assert.doesNotMatch(shown[0].options.body, /Dado pessoal/);
  handlers.notificationclick({ notification: { close() {} }, waitUntil(p) { task = p; } });
  await task;
  assert.deepEqual(opened, ["https://example.test/app/LMC.html"]);
});
