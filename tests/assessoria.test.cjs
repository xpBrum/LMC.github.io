const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function setup({ superadmin = false, access = false, config = null, demands = [], followups = [], error = null, clock = null, files = [], storageError = null, historyError = null } = {}) {
  const elements = new Map();
  const alerts = [];
  const operations = [];
  let modal = "";
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      id, hidden: false, innerHTML: "", textContent: "",
      append(child) { elements.set(child.id, child); },
      addEventListener(_name, fn) { this.click = fn; },
      click() {},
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
    assessoria_historico: [],
  };
  const updates = [];
  class Query {
    constructor(name) { this.name = name; this.filters = []; }
    select() { return this; }
    eq(key, value) { this.filters.push([key, value]); return this; }
    order() { return this; }
    range(start, end) {
      return Promise.resolve({ data: records[this.name].filter((row) =>
        this.filters.every(([key, value]) => row[key] === value)).slice(start, end + 1), error: null });
    }
    update(row) { this.patch = row; return this; }
    insert(row) {
      this.inserting = true;
      if (this.name !== "assessoria_historico" || !historyError) records[this.name].push(row);
      return this;
    }
    single() {
      const row = records[this.name].find((item) => this.filters.every(([key, value]) => item[key] === value));
      if (!row) return Promise.resolve({ data: null, error: { code: "PGRST116", message: "Não encontrado" } });
      updates.push({ table: this.name, patch: this.patch, filters: this.filters });
      Object.assign(row, this.patch, { versao: row.versao + 1 });
      return Promise.resolve({ data: { id: row.id }, error: null });
    }
    maybeSingle() { return Promise.resolve({ data: records[this.name][0] || null, error }); }
    then(resolve, reject) {
      return Promise.resolve({ data: records[this.name],
        error: this.inserting && this.name === "assessoria_historico" ? historyError : null }).then(resolve, reject);
    }
  }
  const client = {
    from: (name) => new Query(name),
    rpc: async () => ({ data: access, error: null }),
    storage: { from: (bucket) => ({
      async list(tenantId, { search, offset, limit }) {
        if (storageError) return { data: null, error: storageError };
        return { data: files.filter((file) => file.startsWith(`${tenantId}/`))
          .map((file) => ({ name: file.slice(tenantId.length + 1) }))
          .filter((file) => file.name.includes(search)).slice(offset, offset + limit), error: null };
      },
      async upload(path, file, options) {
        operations.push({ action: "upload", bucket, path, file, options });
        files.push(path);
        return { data: { path }, error: null };
      },
      async createSignedUrl(path, seconds, options) {
        operations.push({ action: "download", bucket, path, seconds, options });
        return { data: { signedUrl: "https://example.test/download" }, error: null };
      },
      async remove(paths) {
        operations.push({ action: "remove", bucket, paths });
        const index = files.indexOf(paths[0]);
        if (index >= 0) files.splice(index, 1);
        return { data: index < 0 ? [] : [{ name: paths[0] }], error: null };
      },
    }) },
  };
  const window = {
    LMCAuth: {
      assessoriaClient: () => client,
      currentTenantId: () => "tenant",
      currentTenantName: () => "Empresa teste",
      isSuperadmin: () => superadmin,
    },
    crypto: { randomUUID: () => "00000000-0000-4000-8000-000000000301" },
  };
  const context = vm.createContext({
    window, document: { createElement: () => element("new"), getElementById: element },
    $: element, page: "Visão geral", render() {}, console,
    alert(message) { alerts.push(message); }, confirm() { return true; },
    show(html) { modal = html; }, closeM() {},
    TextEncoder, TextDecoder, Uint8Array, btoa, atob,
    Date: clock === null ? Date : class extends Date {
      constructor(...args) { super(...(args.length ? args : [clock])); }
      static now() { return clock; }
    },
    esc: (value) => String(value ?? "").replace(/[&<>"']/g, (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char])),
    iso: (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`,
    mins: (value) => { const [hours, minutes] = value.split(":").map(Number); return hours * 60 + minutes; },
    time: (value) => `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`,
  });
  const source = fs.readFileSync(path.join(__dirname, "..", "assessoria.js"), "utf8");
  vm.runInContext(source, context);
  return { context, elements, window, updates, operations, alerts, records, getModal: () => modal };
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
    demands: [{ id: 1, tenant_id: "tenant", titulo: "<Solicitação>", categoria: "Teste", status: "Recebida", prazo: "2000-01-01T00:00:00Z" }],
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
    demands: [{ id: 1, tenant_id: "tenant", titulo: "Atividade", status: "Programada", execucao_em: "2026-06-02", inicio: "09:00:00", termino: "10:00:00" }],
    followups: [{ tenant_id: "tenant", demanda_id: 1, proximo_em: "2026-06-02", horario: null, assunto: "Retorno", status: "Pendente" }],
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
    ({ id: index + 1, tenant_id: "tenant", titulo: `Demanda ${index}`, status: "Recebida" }));
  const app = setup({ access: true, config: { modalidade: "assessoria" }, demands });
  await tick();
  app.window.LMCAssessoria.open();
  assert.match(app.elements.get("view").innerHTML, /Demandas recebidas[\s\S]*501/);
});

test("visão geral ordena próximas atividades e prazos e abre suas demandas", async () => {
  const date = (days) => {
    const value = new Date();
    value.setDate(value.getDate() + days);
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
  };
  const future = (days) => new Date(Date.now() + days * 86400000).toISOString();
  const app = setup({
    access: true,
    config: { modalidade: "assessoria" },
    demands: [
      { id: 1, tenant_id: "tenant", titulo: "Mais tarde", status: "Programada", execucao_em: date(2), prazo: future(3) },
      { id: 2, tenant_id: "tenant", titulo: "<Primeira>", status: "Recebida", execucao_em: date(1), prazo: future(1) },
      { id: 3, tenant_id: "tenant", titulo: "Finalizada", status: "Concluída", execucao_em: date(1), prazo: future(1) },
      { id: 4, tenant_id: "tenant", titulo: "Passada", status: "Recebida", execucao_em: date(-1), prazo: future(-1) },
    ],
    followups: [{ id: "f", tenant_id: "tenant", demanda_id: 1, assunto: "Retorno", status: "Pendente", proximo_em: date(1), horario: "09:00" }],
  });
  await tick();
  app.window.LMCAssessoria.open();
  const html = app.elements.get("view").innerHTML;
  const activities = html.split("<h3>Próximas atividades</h3>")[1].split("<h3>Próximos prazos</h3>")[0];
  const deadlines = html.split("<h3>Próximos prazos</h3>")[1];
  assert.ok(activities.indexOf("Retorno") < activities.indexOf("&lt;Primeira&gt;"));
  assert.ok(activities.indexOf("&lt;Primeira&gt;") < activities.indexOf("Mais tarde"));
  assert.match(activities, /openDemand\(1\).*Retorno/);
  assert.match(activities, /Sem horário/);
  assert.ok(deadlines.indexOf("&lt;Primeira&gt;") < deadlines.indexOf("Mais tarde"));
  assert.doesNotMatch(activities + deadlines, /Finalizada|Passada|<Primeira>/);
});

test("próximas atividades incluem atividades em curso e sem horário, mas não horários encerrados", async () => {
  const app = setup({
    clock: new Date(2026, 5, 2, 12).getTime(),
    access: true,
    config: { modalidade: "assessoria" },
    demands: [
      { id: 1, tenant_id: "tenant", titulo: "Encerrada hoje", status: "Programada", execucao_em: "2026-06-02", inicio: "09:00", termino: "10:00" },
      { id: 2, tenant_id: "tenant", titulo: "Em curso", status: "Em andamento", execucao_em: "2026-06-02", inicio: "11:00", termino: "13:00" },
      { id: 3, tenant_id: "tenant", titulo: "Sem hora", status: "Recebida", execucao_em: "2026-06-02" },
    ],
    followups: [{ id: "f", tenant_id: "tenant", demanda_id: 3, assunto: "Contato passado", status: "Pendente", proximo_em: "2026-06-02", horario: "10:00" }],
  });
  await tick();
  app.window.LMCAssessoria.open();
  const activities = app.elements.get("view").innerHTML.split("<h3>Próximas atividades</h3>")[1].split("<h3>Próximos prazos</h3>")[0];
  assert.match(activities, /Em curso/);
  assert.match(activities, /Sem hora/);
  assert.doesNotMatch(activities, /Encerrada hoje|Contato passado/);
});

test("anexos privados são vinculados à demanda, escapados e baixados com URL curta", async () => {
  const files = [];
  const app = setup({
    access: true, config: { modalidade: "assessoria" }, files,
    demands: [{ id: 1, tenant_id: "tenant", titulo: "Demanda", status: "Recebida" }],
  });
  await tick();
  await app.window.LMCAssessoria.openDemand(1);
  const form = app.context.document.getElementById("ass-attachment-form");
  form.elements = { namedItem: () => ({ files: [{ name: "<proposta>.pdf", type: "application/pdf", size: 12 }] }) };
  form.querySelector = () => ({ disabled: false });
  await app.window.LMCAssessoria.uploadAttachment({ preventDefault() {}, target: form }, 1);
  assert.equal(app.operations[0].action, "upload");
  assert.equal(app.operations[0].bucket, "assessoria-anexos");
  assert.match(files[0], /^tenant\/1_00000000-0000-4000-8000-000000000301_/);
  assert.equal(app.records.assessoria_historico[0].descricao, "Anexo adicionado: <proposta>.pdf");
  assert.match(app.getModal(), /&lt;proposta&gt;\.pdf/);
  assert.doesNotMatch(app.getModal(), /<proposta>/);
  await app.window.LMCAssessoria.downloadAttachment(1, 0);
  assert.equal(app.operations[1].seconds, 60);
  assert.equal(app.operations[1].options.download, "<proposta>.pdf");
  assert.equal(app.alerts.length, 0);
  await app.window.LMCAssessoria.deleteAttachment(1, 0);
  assert.equal(files.length, 0);
  assert.equal(app.records.assessoria_historico[1].descricao, "Anexo excluído: <proposta>.pdf");
});

test("anexos rejeitam tipo ou tamanho inválido e exibem falha de listagem", async () => {
  const app = setup({
    access: true, config: { modalidade: "assessoria" }, storageError: { message: "rede indisponível" },
    demands: [{ id: 1, tenant_id: "tenant", titulo: "Demanda", status: "Recebida" }],
  });
  await tick();
  await app.window.LMCAssessoria.openDemand(1);
  assert.match(app.getModal(), /Não foi possível carregar os anexos: rede indisponível/);
  const form = { elements: { namedItem: () => ({ files: [{ name: "script.html", type: "text/html", size: 1 }] }) } };
  await app.window.LMCAssessoria.uploadAttachment({ preventDefault() {}, target: form }, 1);
  assert.match(app.alerts[0], /Tipo de arquivo não permitido/);
  form.elements.namedItem = () => ({ files: [{ name: "grande.pdf", type: "application/pdf", size: 10485761 }] });
  await app.window.LMCAssessoria.uploadAttachment({ preventDefault() {}, target: form }, 1);
  assert.match(app.alerts[1], /máximo 10 MB/);
  assert.equal(app.operations.length, 0);
});

test("anexos são paginados e limitados à demanda selecionada", async () => {
  const files = Array.from({ length: 501 }, (_, i) =>
    `tenant/1_00000000-0000-4000-8000-000000000301_${Buffer.from(`arquivo${i}.pdf`).toString("base64url")}`);
  files.push(`tenant/11_00000000-0000-4000-8000-000000000301_${Buffer.from("outra.pdf").toString("base64url")}`);
  const app = setup({
    access: true, config: { modalidade: "assessoria" }, files,
    demands: [{ id: 1, tenant_id: "tenant", titulo: "Demanda", status: "Recebida" }],
  });
  await tick();
  await app.window.LMCAssessoria.openDemand(1);
  assert.match(app.getModal(), /arquivo500\.pdf/);
  assert.doesNotMatch(app.getModal(), /outra\.pdf/);
});

test("falha no histórico é informada sem ocultar o anexo salvo", async () => {
  const files = [];
  const app = setup({
    access: true, config: { modalidade: "assessoria" }, files, historyError: { message: "erro no histórico" },
    demands: [{ id: 1, tenant_id: "tenant", titulo: "Demanda", status: "Recebida" }],
  });
  await tick();
  await app.window.LMCAssessoria.openDemand(1);
  const form = app.context.document.getElementById("ass-attachment-form");
  form.elements = { namedItem: () => ({ files: [{ name: "teste.pdf", type: "application/pdf", size: 12 }] }) };
  form.querySelector = () => ({ disabled: false });
  await app.window.LMCAssessoria.uploadAttachment({ preventDefault() {}, target: form }, 1);
  assert.equal(files.length, 1);
  assert.match(app.alerts[0], /anexo foi enviado.*Registre o acontecimento manualmente/);
  assert.match(app.getModal(), /teste\.pdf/);
});

test("arrastar reagenda a demanda preservando duração e versão", async () => {
  const app = setup({
    access: true,
    config: { modalidade: "assessoria", cor: "#79658f" },
    demands: [{ id: 1, tenant_id: "tenant", titulo: "Atividade", status: "Programada",
      execucao_em: "2026-06-02", inicio: "09:00:00", termino: "10:30:00", versao: 3 }],
  });
  await tick();
  app.window.LMCAssessoria.open();
  app.window.LMCAssessoria.section("Agenda operacional");
  app.window.LMCAssessoria.calendarSelect("2026-06-02");
  const transfer = { value: "", setData(_kind, value) { this.value = value; }, getData() { return this.value; } };
  app.window.LMCAssessoria.calendarDrag({ dataTransfer: transfer }, 0);
  await app.window.LMCAssessoria.calendarDrop({
    preventDefault() {}, dataTransfer: transfer, clientY: 72,
    currentTarget: { getBoundingClientRect: () => ({ top: 0 }) },
  }, "2026-06-03", 8);
  assert.equal(app.updates.length, 1);
  assert.deepEqual({ ...app.updates[0].patch }, { execucao_em: "2026-06-03", inicio: "09:00", termino: "10:30" });
  assert.ok(app.updates[0].filters.some(([key, value]) => key === "versao" && value === 3));
});

test("agenda sinaliza conflitos e ignora arrasto de uma visualização antiga", async () => {
  const app = setup({
    access: true,
    config: { modalidade: "assessoria", cor: "#79658f" },
    demands: [
      { id: 1, tenant_id: "tenant", titulo: "Primeira", status: "Programada", execucao_em: "2026-06-02", inicio: "09:00:00", termino: "10:00:00", versao: 0 },
      { id: 2, tenant_id: "tenant", titulo: "Segunda", status: "Recebida", execucao_em: "2026-06-02", inicio: "09:30:00", termino: "10:30:00", versao: 0 },
    ],
  });
  await tick();
  app.window.LMCAssessoria.open();
  app.window.LMCAssessoria.section("Agenda operacional");
  app.window.LMCAssessoria.calendarSelect("2026-06-02");
  assert.match(app.elements.get("view").innerHTML, /Conflito/);
  const transfer = { value: "", setData(_kind, value) { this.value = value; }, getData() { return this.value; } };
  app.window.LMCAssessoria.calendarDrag({ dataTransfer: transfer }, 0);
  app.window.LMCAssessoria.calendarMode("Semana");
  await app.window.LMCAssessoria.calendarDrop({
    preventDefault() {}, dataTransfer: transfer, clientY: 72,
    currentTarget: { getBoundingClientRect: () => ({ top: 0 }) },
  }, "2026-06-03", 8);
  assert.equal(app.updates.length, 0);
});
