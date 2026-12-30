const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function setup({ superadmin = false, access = false, config = null, demands = [], followups = [], error = null } = {}) {
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      id, hidden: false, innerHTML: "", textContent: "",
      append(child) { elements.set(child.id, child); },
      addEventListener(_name, fn) { this.click = fn; },
      querySelectorAll() { return []; },
    });
    return elements.get(id);
  }
  const records = {
    assessoria_config: config ? [config] : [],
    assessoria_demandas: demands,
    assessoria_followups: followups,
    assessoria_categorias: [],
    assessoria_modelos: [],
    assessoria_checklist: [],
  };
  class Query {
    constructor(name) { this.name = name; }
    select() { return this; }
    eq() { return this; }
    order() { return this; }
    range(start, end) { return Promise.resolve({ data: records[this.name].slice(start, end + 1), error: null }); }
    maybeSingle() { return Promise.resolve({ data: records[this.name][0] || null, error }); }
    then(resolve, reject) { return Promise.resolve({ data: records[this.name], error: null }).then(resolve, reject); }
  }
  const client = {
    from: (name) => new Query(name),
    rpc: async () => ({ data: access, error: null }),
  };
  const window = {
    LMCAuth: {
      assessoriaClient: () => client,
      currentTenantId: () => "tenant",
      currentTenantName: () => "Empresa teste",
      isSuperadmin: () => superadmin,
    },
  };
  const context = vm.createContext({
    window, document: { createElement: () => element("new"), getElementById: element },
    $: element, page: "Visão geral", render() {}, console, alert() {},
    esc: (value) => String(value ?? "").replace(/[&<>"']/g, (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char])),
    iso: (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`,
  });
  const source = fs.readFileSync(path.join(__dirname, "..", "assessoria.js"), "utf8");
  vm.runInContext(source, context);
  return { context, elements, window };
}
const tick = () => new Promise((resolve) => setImmediate(resolve));

test("administrador não autorizado não vê o módulo de assessoria", async () => {
  const app = setup({ config: { modalidade: "assessoria" }, access: false });
  await tick();
  assert.equal(app.elements.get("assessoria-nav").hidden, true);
});

test("assessoria apresenta demandas reais, sinaliza atraso e escapa os dados", async () => {
  const app = setup({
    access: true,
    config: { modalidade: "assessoria" },
    demands: [{ id: 1, titulo: "<Solicitação>", categoria: "Teste", status: "Recebida", prazo: "2000-01-01T00:00:00Z" }],
  });
  await tick();
  assert.equal(app.elements.get("assessoria-nav").hidden, false);
  app.window.LMCAssessoria.open();
  app.window.LMCAssessoria.filter("atrasada");
  const html = app.elements.get("view").innerHTML;
  assert.match(html, /&lt;Solicitação&gt;/);
  assert.match(html, /Recebida · Atrasada/);
  assert.doesNotMatch(html, /<Solicitação>/);
});

test("falha ao carregar é informada à superadmin", async () => {
  const app = setup({ superadmin: true, error: { message: "rede indisponível" } });
  await tick();
  app.window.LMCAssessoria.open();
  assert.match(app.elements.get("view").innerHTML, /rede indisponível/);
  assert.match(app.elements.get("view").innerHTML, /Tentar novamente/);
});

test("agenda mostra demanda e follow-up vinculados sem inventar horários", async () => {
  const app = setup({
    access: true,
    config: { modalidade: "assessoria", cor: "#79658f" },
    demands: [{ id: 1, titulo: "Atividade", status: "Programada", execucao_em: "2026-06-02", inicio: "09:00:00", termino: "10:00:00" }],
    followups: [{ demanda_id: 1, proximo_em: "2026-06-02", horario: null, assunto: "Retorno", status: "Pendente" }],
  });
  await tick();
  app.window.LMCAssessoria.open();
  app.window.LMCAssessoria.section("Agenda operacional");
  app.window.LMCAssessoria.calendarSelect("2026-06-02");
  const html = app.elements.get("view").innerHTML;
  assert.match(html, /09:00 · Demanda/);
  assert.match(html, /Sem horário · Follow-up/);
  assert.match(html, /openDemand\(1\)/);
});

test("carregamento busca todas as páginas de demandas", async () => {
  const demands = Array.from({ length: 501 }, (_, index) =>
    ({ id: index + 1, titulo: `Demanda ${index}`, status: "Recebida" }));
  const app = setup({ access: true, config: { modalidade: "assessoria" }, demands });
  await tick();
  app.window.LMCAssessoria.open();
  assert.match(app.elements.get("view").innerHTML, /Demandas recebidas[\s\S]*501/);
});
