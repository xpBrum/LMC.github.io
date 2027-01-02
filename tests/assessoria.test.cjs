const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function setup({ superadmin = false, access = false, config = null, demands = [], followups = [], times = [], trips = [], contacts = [], routines = [], manualSections = [], series = [], occurrences = [], error = null, accessError = null, clock = null, files = [], storageError = null, historyError = null, confirmResult = true } = {}) {
  const elements = new Map();
  const alerts = [];
  const confirmations = [];
  const operations = [];
  let modal = "";
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      id, hidden: false, innerHTML: "", textContent: "",
      append(child) { elements.set(child.id, child); },
      insertAdjacentHTML(_position, html) { this.innerHTML = html + this.innerHTML; },
      addEventListener(_name, fn) { this.click = fn; },
      click() {},
      querySelectorAll() { return []; },
    });
    return elements.get(id);
  }
  const records = {
    assessoria_config: config ? [config] : [],
    assessoria_acessos: [],
    assessoria_demandas: demands,
    assessoria_followups: followups,
    assessoria_categorias: [],
    assessoria_modelos: [],
    assessoria_checklist: [],
    assessoria_historico: [],
    assessoria_tempos: times,
    assessoria_viagens: trips,
    assessoria_contatos: contacts,
    assessoria_rotinas: routines,
    assessoria_manual: manualSections,
    assessoria_series: series,
    assessoria_ocorrencias: occurrences,
  };
  const updates = [];
  class Query {
    constructor(name) { this.name = name; this.filters = []; }
    select() { return this; }
    eq(key, value) { this.filters.push([key, value]); return this; }
    order() { return this; }
    range(start, end) {
      return Promise.resolve({ data: records[this.name].filter((row) =>
        this.filters.every(([key, value]) => row[key] === value)).slice(start, end + 1).map((row) => ({ ...row })), error: null });
    }
    update(row) { this.patch = row; return this; }
    insert(row) {
      this.inserting = true;
      if (["assessoria_tempos", "assessoria_viagens", "assessoria_contatos", "assessoria_rotinas", "assessoria_manual", "assessoria_series", "assessoria_ocorrencias"].includes(this.name)) {
        Object.assign(row, { id: "00000000-0000-4000-8000-000000000401", versao: 0 });
      }
      if (this.name !== "assessoria_historico" || !historyError) records[this.name].push(row);
      this.inserted = row;
      return this;
    }
    delete() { this.deleting = true; return this; }
    single() {
      if (this.inserting) return Promise.resolve({ data: { id: this.inserted.id }, error: null });
      const row = records[this.name].find((item) => this.filters.every(([key, value]) => item[key] === value));
      if (!row) return Promise.resolve({ data: null, error: { code: "PGRST116", message: "Não encontrado" } });
      updates.push({ table: this.name, patch: this.patch, filters: this.filters });
      if (this.deleting) {
        records[this.name].splice(records[this.name].indexOf(row), 1);
        return Promise.resolve({ data: { id: row.id }, error: null });
      }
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
    rpc: async (name, args) => {
      if (["criar_demanda_assessoria_com_tempo", "salvar_config_assessoria"].includes(name)) operations.push({ action: "rpc", name, args });
      return { data: access, error: accessError };
    },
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
      listManagement: async () => ({ admins: [] }),
    },
    crypto: { randomUUID: () => "00000000-0000-4000-8000-000000000301" },
  };
  const context = vm.createContext({
    window, document: { createElement: () => element("new"), getElementById: element },
    $: element, page: "Visão geral", render() { element("view").innerHTML = "<p>Conteúdo de atendimento</p>"; }, console,
    alert(message) { alerts.push(message); }, confirm(message) { confirmations.push(message); return confirmResult; },
    show(html) { modal = html; }, closeM() {},
    FormData: class {
      constructor(form) { this.values = form.testValues; }
      [Symbol.iterator]() { return Object.entries(this.values)[Symbol.iterator](); }
      get(name) { return this.values[name]; }
      getAll(name) { const value = this.values[name]; return value === undefined ? [] : [].concat(value); }
    },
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
  return { context, elements, window, updates, operations, alerts, confirmations, records, getModal: () => modal };
}
const tick = () => new Promise((resolve) => setImmediate(resolve));

test("administrador não autorizado não vê o módulo de assessoria", async () => {
  const app = setup({ config: { modalidade: "assessoria" }, access: false });
  await tick();
  assert.equal(app.elements.get("assessoria-nav").hidden, true);
});

test("calendário da empresa respeita acesso e módulo de assessoria", async () => {
  const demand = { id: 1, tenant_id: "tenant", titulo: "Demanda local", status: "Programada",
    execucao_em: "2026-06-02", inicio: "09:00:00", termino: "10:00:00" };
  const allowed = setup({ access: true, config: { modalidade: "assessoria" }, demands: [demand] });
  const denied = setup({ access: false, config: { modalidade: "assessoria" }, demands: [demand] });
  const disabled = setup({ access: true, config: { modalidade: "assessoria", modulos: { agenda: false } }, demands: [demand] });
  await tick();
  const events = allowed.window.LMCAssessoria.companyCalendar(["2026-06-02"]);
  assert.equal(events.length, 1);
  assert.equal(events[0].client, "Demanda local");
  assert.equal(events[0].tenantId, "tenant");
  assert.equal(denied.window.LMCAssessoria.companyCalendar(["2026-06-02"]).length, 0);
  assert.equal(disabled.window.LMCAssessoria.companyCalendar(["2026-06-02"]).length, 0);
  vm.runInContext("page = 'Agenda'; render()", allowed.context);
  assert.match(allowed.elements.get("view").innerHTML, /Conteúdo de atendimento/);
  vm.runInContext("page = 'Agenda'; render()", disabled.context);
  assert.match(disabled.elements.get("view").innerHTML, /desativado/);
});

test("módulos desativados ocultam navegação, indicadores e edição da demanda vinculada", async () => {
  const app = setup({
    access: true,
    config: { modalidade: "integrada", modulos: { demandas: false, viagens: false, atClientes: false } },
    demands: [{ id: 1, tenant_id: "tenant", titulo: "Atividade", status: "Programada",
      execucao_em: "2026-06-02", inicio: "09:00:00", termino: "10:00:00", solicitante: "Pessoa" }],
    followups: [{ id: "f1", tenant_id: "tenant", demanda_id: 1, proximo_em: "2026-06-02",
      horario: "11:00", assunto: "Retorno", status: "Pendente" }],
  });
  await tick();
  app.window.LMCAssessoria.open();
  let html = app.elements.get("view").innerHTML;
  assert.doesNotMatch(html, /Demandas recebidas|Viagens em planejamento|>Central de demandas</);
  assert.match(html, /Follow-ups do dia/);
  app.window.LMCAssessoria.section("Agenda operacional");
  app.window.LMCAssessoria.calendarSelect("2026-06-02");
  html = app.elements.get("view").innerHTML;
  assert.match(html, /09:00 · Demanda/);
  assert.match(html, /11:00 · Follow-up/);
  assert.doesNotMatch(html, /\+ Demanda/);
  let dragged = false;
  app.window.LMCAssessoria.calendarDrag({ dataTransfer: { setData() { dragged = true; } } }, 0);
  assert.equal(dragged, false);
  await app.window.LMCAssessoria.openDemand(1);
  html = app.getModal();
  assert.match(html, /somente para consulta/);
  assert.match(html, /Pessoa/);
  assert.match(html, /\+ Follow-up/);
  assert.doesNotMatch(html, /Editar demanda|Adicionar anexo|Novo registro/);
  app.window.LMCAssessoria.editDemand(1);
  assert.match(app.alerts.at(-1), /desativado/);
  assert.equal(app.window.LMCAssessoria.legacyAllowed("atClientes"), false);
  assert.equal(app.window.LMCAssessoria.legacyAllowed("atAgenda"), true);
});

test("configuração salva flags e preserva valores anteriores da grade e extensões", async () => {
  const app = setup({ superadmin: true, access: true,
    config: { modalidade: "integrada", cor: "#79658f", modulos: { agendaInicio: 7, agendaFim: 18, extra: "preservar" } } });
  await tick();
  await app.window.LMCAssessoria.configure();
  assert.match(app.getModal(), /Módulos da assessoria/);
  const form = app.elements.get("form");
  form.testValues = { modalidade: "integrada", cor: "#79658f", agendaInicio: "7", agendaFim: "18", mod_followups: "on" };
  form.querySelector = () => ({ disabled: false });
  await form.onsubmit({ preventDefault() {} });
  const args = app.operations.find((entry) => entry.name === "salvar_config_assessoria").args;
  assert.equal(args.p_modulos.followups, true);
  assert.equal(args.p_modulos.demandas, false);
  assert.equal(args.p_modulos.agendaInicio, 7);
  assert.equal(args.p_modulos.agendaFim, 18);
  assert.equal(args.p_modulos.extra, "preservar");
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

test("falha na configuração preserva atendimento e mostra aviso com nova tentativa", async () => {
  const app = setup({ superadmin: true, error: { message: "configuração indisponível" } });
  await tick();
  assert.equal(app.window.LMCAssessoria.legacyAllowed("atClientes"), true);
  assert.match(app.elements.get("view").innerHTML, /Conteúdo de atendimento/);
  assert.match(app.elements.get("view").innerHTML, /configuração indisponível/);
  assert.match(app.elements.get("view").innerHTML, /Tentar novamente/);
});

test("falha no acesso à assessoria preserva flags de atendimento já carregadas", async () => {
  const app = setup({ superadmin: true, config: { modalidade: "integrada", modulos: { atClientes: false } },
    accessError: { message: "permissão indisponível" } });
  await tick();
  assert.equal(app.window.LMCAssessoria.legacyAllowed("atClientes"), false);
  assert.equal(app.window.LMCAssessoria.legacyAllowed("atAgenda"), true);
  assert.match(app.elements.get("view").innerHTML, /permissão indisponível/);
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

test("horas mensais somam somente lançamentos do mês e abrem seus registros", async () => {
  const app = setup({
    clock: new Date(2026, 5, 15, 12).getTime(), access: true, config: { modalidade: "assessoria" },
    demands: [{ id: 1, tenant_id: "tenant", titulo: "<Demanda>", status: "Recebida", minutos: 45 }],
    times: [
      { id: "a", tenant_id: "tenant", demanda_id: 1, data: "2026-06-01", minutos: 75, descricao: "<Reunião>" },
      { id: "b", tenant_id: "tenant", demanda_id: 1, data: "2026-06-30", minutos: 40, descricao: "Final" },
      { id: "c", tenant_id: "tenant", demanda_id: 1, data: "2026-05-31", minutos: 20, descricao: "Anterior" },
      { id: "d", tenant_id: "tenant", demanda_id: 1, data: "2025-06-01", minutos: 100, descricao: "Ano anterior" },
      { id: "e", tenant_id: "other", demanda_id: 1, data: "2026-06-01", minutos: 1000, descricao: "Outro contratante" },
    ],
  });
  await tick();
  app.window.LMCAssessoria.open();
  assert.match(app.elements.get("view").innerHTML, /Horas trabalhadas no mês[\s\S]*1h 55min/);
  assert.match(app.elements.get("view").innerHTML, /Tempos anteriores sem data/);
  app.window.LMCAssessoria.showTimeMonth();
  let html = app.elements.get("view").innerHTML;
  assert.match(html, /Total: 1h 55min/);
  assert.match(html, /&lt;Demanda&gt;/);
  assert.match(html, /&lt;Reunião&gt;/);
  assert.doesNotMatch(html, />Anterior<|Outro contratante|Ano anterior/);
  app.window.LMCAssessoria.timeMonth("2026-05");
  html = app.elements.get("view").innerHTML;
  assert.match(html, /Total: 0h 20min/);
  assert.match(html, /Anterior/);
  app.window.LMCAssessoria.timeMonth("2026-13");
  assert.match(app.alerts[0], /mês válido/);
  assert.match(app.elements.get("view").innerHTML, /2026-05/);
});

test("cálculo mensal inclui lançamentos após a primeira página", async () => {
  const times = Array.from({ length: 501 }, (_, index) =>
    ({ id: String(index), tenant_id: "tenant", demanda_id: 1, data: "2026-06-01", minutos: 1, descricao: "" }));
  const app = setup({ clock: new Date(2026, 5, 15, 12).getTime(), access: true,
    config: { modalidade: "assessoria" }, times,
    demands: [{ id: 1, tenant_id: "tenant", titulo: "Demanda", status: "Recebida" }] });
  await tick();
  app.window.LMCAssessoria.open();
  assert.match(app.elements.get("view").innerHTML, /Horas trabalhadas no mês[\s\S]*8h 21min/);
});

test("registro de tempo exige data e minutos positivos, e suporta edição e exclusão", async () => {
  const app = setup({
    clock: new Date(2026, 5, 15, 12).getTime(), access: true, config: { modalidade: "assessoria" },
    demands: [{ id: 1, tenant_id: "tenant", titulo: "Demanda", status: "Recebida" }],
  });
  await tick();
  app.window.LMCAssessoria.editTime(1);
  const form = app.elements.get("form");
  form.querySelector = () => ({ disabled: false });
  form.testValues = { data: "2026-02-30", minutos: "30", descricao: "Teste" };
  await form.onsubmit({ preventDefault() {} });
  assert.match(app.alerts.pop(), /data válida/);
  form.testValues = { data: "2026-06-15", minutos: "0", descricao: "Teste" };
  await form.onsubmit({ preventDefault() {} });
  assert.match(app.alerts.pop(), /maiores que zero/);
  form.testValues = { data: "2026-06-15", minutos: "90", descricao: "Reunião" };
  await form.onsubmit({ preventDefault() {} });
  assert.equal(app.records.assessoria_tempos[0].minutos, 90);
  assert.match(app.getModal(), /1h 30min/);
  const id = app.records.assessoria_tempos[0].id;
  app.window.LMCAssessoria.editTime(1, id);
  form.testValues = { data: "2026-06-16", minutos: "45", descricao: "Retorno" };
  await form.onsubmit({ preventDefault() {} });
  assert.equal(app.records.assessoria_tempos[0].minutos, 45);
  assert.ok(app.updates[0].filters.some(([key, value]) => key === "versao" && value === 0));
  assert.match(app.getModal(), /0h 45min/);
  await app.window.LMCAssessoria.deleteTime(1, id);
  assert.equal(app.records.assessoria_tempos.length, 0);
  assert.match(app.getModal(), /Nenhum tempo registrado com data/);
});

test("nova demanda envia tempo inicial e data na mesma operação", async () => {
  const app = setup({ clock: new Date(2026, 5, 15, 12).getTime(), access: true, config: { modalidade: "assessoria" } });
  await tick();
  app.window.LMCAssessoria.editDemand();
  const form = app.elements.get("form");
  form.querySelector = () => ({ disabled: false });
  form.testValues = { titulo: "Nova demanda", recebido_em: "2026-06-15T12:00", solicitante: "", area: "", canal: "",
    categoria: "", descricao: "", prioridade: "Normal", prazo: "", execucao_em: "", inicio: "", termino: "",
    status: "Recebida", proxima_acao: "", observacoes: "", tempo_inicial: "45", data_tempo: "2026-06-15" };
  await form.onsubmit({ preventDefault() {} });
  assert.equal(app.operations[0].name, "criar_demanda_assessoria_com_tempo");
  assert.equal(app.operations[0].args.p_data, "2026-06-15");
  assert.equal(app.operations[0].args.p_minutos, 45);
  assert.equal(app.operations[0].args.p_dados.titulo, "Nova demanda");
  assert.equal("tempo_inicial" in app.operations[0].args.p_dados, false);
});

test("edição concorrente de tempo não substitui registro atualizado", async () => {
  const times = [{ id: "time-1", tenant_id: "tenant", demanda_id: 1, data: "2026-06-15", minutos: 10, descricao: "", versao: 0 }];
  const app = setup({ access: true, config: { modalidade: "assessoria" }, times,
    demands: [{ id: 1, tenant_id: "tenant", titulo: "Demanda", status: "Recebida" }] });
  await tick();
  app.window.LMCAssessoria.editTime(1, "time-1");
  const form = app.elements.get("form");
  form.querySelector = () => ({ disabled: false });
  form.testValues = { data: "2026-06-15", minutos: "30", descricao: "" };
  times[0].versao = 1;
  times[0].minutos = 20;
  await form.onsubmit({ preventDefault() {} });
  assert.equal(times[0].minutos, 20);
  assert.match(app.alerts[0], /alterado ou removido/);
});

test("indicador de viagens abre somente viagens em planejamento", async () => {
  const app = setup({
    access: true, config: { modalidade: "assessoria" },
    trips: [
      { id: "a", tenant_id: "tenant", titulo: "<Planejada>", destino: "Lisboa", status: "Em planejamento" },
      { id: "b", tenant_id: "tenant", titulo: "Confirmada", destino: "", status: "Confirmada" },
      { id: "c", tenant_id: "other", titulo: "Outro contratante", status: "Em planejamento" },
    ],
  });
  await tick();
  app.window.LMCAssessoria.open();
  assert.match(app.elements.get("view").innerHTML, /Viagens em planejamento[\s\S]*metric">1/);
  app.window.LMCAssessoria.filter("viagens-planejamento");
  let html = app.elements.get("view").innerHTML;
  assert.match(html, /&lt;Planejada&gt;/);
  assert.doesNotMatch(html, />Confirmada<\/td>|Outro contratante|<Planejada>/);
  app.window.LMCAssessoria.tripFilter("");
  html = app.elements.get("view").innerHTML;
  assert.match(html, />Confirmada<\/td>/);
});

test("cadastros após a primeira página permanecem disponíveis", async () => {
  const trips = Array.from({ length: 501 }, (_, index) =>
    ({ id: String(index), tenant_id: "tenant", titulo: `Viagem ${index}`, status: "Em planejamento" }));
  const contacts = Array.from({ length: 501 }, (_, index) =>
    ({ id: String(index), tenant_id: "tenant", nome: `Contato ${index}` }));
  const routines = Array.from({ length: 501 }, (_, index) =>
    ({ id: String(index), tenant_id: "tenant", titulo: `Rotina ${index}`, status: "Ativa", frequencia: "Mensal" }));
  const manualSections = Array.from({ length: 501 }, (_, index) =>
    ({ id: String(index), tenant_id: "tenant", titulo: `Seção ${index}`, conteudo: "Texto" }));
  const app = setup({ access: true, config: { modalidade: "assessoria" }, trips, contacts, routines, manualSections });
  await tick();
  app.window.LMCAssessoria.open();
  assert.match(app.elements.get("view").innerHTML, /Viagens em planejamento[\s\S]*metric">501/);
  app.window.LMCAssessoria.section("Contatos");
  assert.match(app.elements.get("view").innerHTML, /Contato 500/);
  app.window.LMCAssessoria.section("Rotinas administrativas");
  assert.match(app.elements.get("view").innerHTML, /Rotina 500/);
  app.window.LMCAssessoria.section("Manual do contratante");
  assert.match(app.elements.get("view").innerHTML, /Seção 500/);
});

test("viagens validam período e permitem criar, editar e excluir", async () => {
  const app = setup({ access: true, config: { modalidade: "assessoria" } });
  await tick();
  app.window.LMCAssessoria.open();
  app.window.LMCAssessoria.section("Viagens");
  app.window.LMCAssessoria.editTrip();
  const form = app.elements.get("form");
  form.querySelector = () => ({ disabled: false });
  form.testValues = { titulo: "Viagem teste", destino: "Lisboa", data_inicio: "2026-07-10",
    data_fim: "2026-07-09", status: "Em planejamento", observacoes: "" };
  await form.onsubmit({ preventDefault() {} });
  assert.match(app.alerts.pop(), /término não pode anteceder/);
  assert.equal(app.records.assessoria_viagens.length, 0);
  form.testValues.data_fim = "2026-07-12";
  await form.onsubmit({ preventDefault() {} });
  const id = app.records.assessoria_viagens[0].id;
  assert.match(app.elements.get("view").innerHTML, /Viagem teste/);
  app.window.LMCAssessoria.editTrip(id);
  form.testValues.status = "Confirmada";
  await form.onsubmit({ preventDefault() {} });
  assert.equal(app.records.assessoria_viagens[0].status, "Confirmada");
  assert.ok(app.updates[0].filters.some(([key, value]) => key === "versao" && value === 0));
  await app.window.LMCAssessoria.deleteCatalog("trips", id);
  assert.equal(app.records.assessoria_viagens.length, 0);
});

test("rotinas administrativas validam dados e permitem criar, editar e excluir", async () => {
  const app = setup({ access: true, config: { modalidade: "assessoria" } });
  await tick();
  app.window.LMCAssessoria.open();
  app.window.LMCAssessoria.section("Rotinas administrativas");
  assert.match(app.elements.get("view").innerHTML, /não geram atividades nem lembretes automáticos/);
  app.window.LMCAssessoria.editRoutine();
  const form = app.elements.get("form");
  form.querySelector = () => ({ disabled: false });
  form.testValues = { titulo: " ", descricao: "", frequencia: "Mensal", proxima_em: "2026-02-30", status: "Ativa", observacoes: "" };
  await form.onsubmit({ preventDefault() {} });
  assert.match(app.alerts.pop(), /título/);
  form.testValues.titulo = "<Revisão>";
  await form.onsubmit({ preventDefault() {} });
  assert.match(app.alerts.pop(), /data válida/);
  form.testValues.proxima_em = "2026-03-01";
  await form.onsubmit({ preventDefault() {} });
  const id = app.records.assessoria_rotinas[0].id;
  assert.match(app.elements.get("view").innerHTML, /&lt;Revisão&gt;/);
  app.window.LMCAssessoria.editRoutine(id);
  form.testValues.status = "Pausada";
  await form.onsubmit({ preventDefault() {} });
  assert.equal(app.records.assessoria_rotinas[0].status, "Pausada");
  assert.ok(app.updates[0].filters.some(([key, value]) => key === "versao" && value === 0));
  await app.window.LMCAssessoria.deleteCatalog("routines", id);
  assert.equal(app.records.assessoria_rotinas.length, 0);
});

test("rotinas desativadas ficam ocultas e alterações concorrentes são recusadas", async () => {
  const routines = [{ id: "routine-1", tenant_id: "tenant", titulo: "Original", descricao: "", frequencia: "Semanal",
    proxima_em: null, status: "Ativa", observacoes: "", versao: 0 }];
  const disabled = setup({ access: true, config: { modalidade: "assessoria", modulos: { rotinas: false } }, routines });
  await tick();
  disabled.window.LMCAssessoria.open();
  assert.doesNotMatch(disabled.elements.get("view").innerHTML, />Rotinas administrativas</);
  disabled.window.LMCAssessoria.editRoutine("routine-1");
  assert.match(disabled.alerts.pop(), /desativado/);
  const app = setup({ access: true, config: { modalidade: "assessoria" }, routines });
  await tick();
  app.window.LMCAssessoria.editRoutine("routine-1");
  const form = app.elements.get("form");
  form.querySelector = () => ({ disabled: false });
  form.testValues = { titulo: "Alteração antiga", descricao: "", frequencia: "Semanal", proxima_em: "", status: "Ativa", observacoes: "" };
  routines[0].versao = 1;
  routines[0].titulo = "Alteração concorrente";
  await form.onsubmit({ preventDefault() {} });
  assert.equal(routines[0].titulo, "Alteração concorrente");
  assert.match(app.alerts.pop(), /alterado ou removido/);
});

test("manual permite criar, consultar, editar e excluir seções em texto", async () => {
  const app = setup({ access: true, config: { modalidade: "assessoria" } });
  await tick();
  app.window.LMCAssessoria.open();
  app.window.LMCAssessoria.section("Manual do contratante");
  app.window.LMCAssessoria.editManualSection();
  const form = app.elements.get("form");
  form.querySelector = () => ({ disabled: false });
  form.testValues = { titulo: " ", conteudo: "Texto" };
  await form.onsubmit({ preventDefault() {} });
  assert.match(app.alerts.pop(), /título/);
  form.testValues = { titulo: "Instruções", conteudo: " " };
  await form.onsubmit({ preventDefault() {} });
  assert.match(app.alerts.pop(), /conteúdo/);
  form.testValues.conteudo = "x".repeat(20001);
  await form.onsubmit({ preventDefault() {} });
  assert.match(app.alerts.pop(), /20.000/);
  form.testValues = { titulo: "<Nome>", conteudo: "Linha 1\n<script>alert(1)</script>" };
  await form.onsubmit({ preventDefault() {} });
  const id = app.records.assessoria_manual[0].id;
  assert.match(app.elements.get("view").innerHTML, /&lt;Nome&gt;/);
  assert.match(app.elements.get("view").innerHTML, /Linha 1\n&lt;script&gt;/);
  assert.doesNotMatch(app.elements.get("view").innerHTML, /<script>/);
  app.window.LMCAssessoria.editManualSection(id);
  form.testValues.conteudo = "Texto atualizado";
  await form.onsubmit({ preventDefault() {} });
  assert.equal(app.records.assessoria_manual[0].conteudo, "Texto atualizado");
  assert.ok(app.updates[0].filters.some(([key, value]) => key === "versao" && value === 0));
  await app.window.LMCAssessoria.deleteCatalog("manualSections", id);
  assert.equal(app.records.assessoria_manual.length, 0);
});

test("manual desativado fica oculto e edição concorrente não sobrescreve conteúdo", async () => {
  const manualSections = [{ id: "section-1", tenant_id: "tenant", titulo: "Seção", conteudo: "Original", versao: 0 }];
  const disabled = setup({ access: true, config: { modalidade: "assessoria", modulos: { manual: false } }, manualSections });
  await tick();
  disabled.window.LMCAssessoria.open();
  assert.doesNotMatch(disabled.elements.get("view").innerHTML, />Manual do contratante</);
  disabled.window.LMCAssessoria.editManualSection("section-1");
  assert.match(disabled.alerts.pop(), /desativado/);
  const app = setup({ access: true, config: { modalidade: "assessoria" }, manualSections });
  await tick();
  app.window.LMCAssessoria.editManualSection("section-1");
  const form = app.elements.get("form");
  form.querySelector = () => ({ disabled: false });
  form.testValues = { titulo: "Seção", conteudo: "Edição antiga" };
  manualSections[0].versao = 1;
  manualSections[0].conteudo = "Edição concorrente";
  await form.onsubmit({ preventDefault() {} });
  assert.equal(manualSections[0].conteudo, "Edição concorrente");
  assert.match(app.alerts.pop(), /alterado ou removido/);
});

test("contatos são escapados e edição concorrente não sobrescreve alterações", async () => {
  const contacts = [{ id: "contact-1", tenant_id: "tenant", nome: "<Pessoa>", empresa: "Empresa",
    cargo: "", telefone: "", email: "", observacoes: "", versao: 0 }];
  const app = setup({ access: true, config: { modalidade: "assessoria" }, contacts });
  await tick();
  app.window.LMCAssessoria.open();
  app.window.LMCAssessoria.section("Contatos");
  assert.match(app.elements.get("view").innerHTML, /&lt;Pessoa&gt;/);
  app.window.LMCAssessoria.editContact("contact-1");
  const form = app.elements.get("form");
  form.querySelector = () => ({ disabled: false });
  form.testValues = { nome: "   ", empresa: "", cargo: "", telefone: "", email: "", observacoes: "" };
  await form.onsubmit({ preventDefault() {} });
  assert.match(app.alerts.pop(), /nome de até 300/);
  form.testValues.nome = "Outro nome";
  contacts[0].versao = 1;
  contacts[0].nome = "Mudança concorrente";
  await form.onsubmit({ preventDefault() {} });
  assert.equal(contacts[0].nome, "Mudança concorrente");
  assert.match(app.alerts.pop(), /alterado ou removido/);
});

test("contatos permitem criar e excluir sem afetar outras listas", async () => {
  const app = setup({ access: true, config: { modalidade: "assessoria" } });
  await tick();
  app.window.LMCAssessoria.open();
  app.window.LMCAssessoria.section("Contatos");
  app.window.LMCAssessoria.editContact();
  const form = app.elements.get("form");
  form.querySelector = () => ({ disabled: false });
  form.testValues = { nome: " Pessoa teste ", empresa: "Empresa", cargo: "Assistente",
    telefone: "123", email: "teste@example.com", observacoes: "Observação" };
  await form.onsubmit({ preventDefault() {} });
  const id = app.records.assessoria_contatos[0].id;
  assert.equal(app.records.assessoria_contatos[0].nome, "Pessoa teste");
  assert.match(app.elements.get("view").innerHTML, /teste@example\.com/);
  await app.window.LMCAssessoria.deleteCatalog("contacts", id);
  assert.equal(app.records.assessoria_contatos.length, 0);
  assert.equal(app.records.assessoria_viagens.length, 0);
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

test("agenda sinaliza conflitos de follow-ups e respeita o término da atividade", async () => {
  const app = setup({
    access: true, config: { modalidade: "assessoria" },
    demands: [{ id: 1, tenant_id: "tenant", titulo: "Atividade", status: "Programada",
      execucao_em: "2026-06-02", inicio: "09:00", termino: "10:00" }],
    followups: [
      { id: "f1", tenant_id: "tenant", demanda_id: 1, proximo_em: "2026-06-02", horario: "09:30", assunto: "Dentro", status: "Pendente" },
      { id: "f2", tenant_id: "tenant", demanda_id: 1, proximo_em: "2026-06-02", horario: "10:00", assunto: "No término", status: "Pendente" },
      { id: "f3", tenant_id: "tenant", demanda_id: 1, proximo_em: "2026-06-02", horario: "10:15", assunto: "Mesmo horário 1", status: "Pendente" },
      { id: "f4", tenant_id: "tenant", demanda_id: 1, proximo_em: "2026-06-02", horario: "10:15", assunto: "Mesmo horário 2", status: "Pendente" },
    ],
  });
  await tick();
  app.window.LMCAssessoria.open();
  app.window.LMCAssessoria.section("Agenda operacional");
  app.window.LMCAssessoria.calendarSelect("2026-06-02");
  const html = app.elements.get("view").innerHTML;
  assert.match(html, /Demanda · Conflito<strong>Atividade/);
  assert.match(html, /Follow-up · Conflito<strong>Dentro/);
  assert.match(html, /Follow-up<strong>No término/);
  assert.match(html, /Follow-up · Conflito<strong>Mesmo horário 1/);
  assert.match(html, /Follow-up · Conflito<strong>Mesmo horário 2/);
});

test("arrasto pede confirmação para conflitos envolvendo follow-ups", async () => {
  const app = setup({
    access: true, config: { modalidade: "assessoria" }, confirmResult: false,
    demands: [{ id: 1, tenant_id: "tenant", titulo: "Atividade", status: "Programada",
      execucao_em: "2026-06-02", inicio: "09:00", termino: "10:00", versao: 0 }],
    followups: [{ id: "f1", tenant_id: "tenant", demanda_id: 1, proximo_em: "2026-06-02",
      horario: "11:00", assunto: "Retorno", status: "Pendente", versao: 0 }],
  });
  await tick();
  app.window.LMCAssessoria.open();
  app.window.LMCAssessoria.section("Agenda operacional");
  app.window.LMCAssessoria.calendarSelect("2026-06-02");
  const transfer = { value: "", setData(_kind, value) { this.value = value; }, getData() { return this.value; } };
  const drop = (clientY) => app.window.LMCAssessoria.calendarDrop({
    preventDefault() {}, dataTransfer: transfer, clientY,
    currentTarget: { getBoundingClientRect: () => ({ top: 0 }) },
  }, "2026-06-02", 8);
  app.window.LMCAssessoria.calendarDrag({ dataTransfer: transfer }, 0);
  await drop(216);
  app.window.LMCAssessoria.calendarDrag({ dataTransfer: transfer }, 1);
  await drop(72);
  assert.equal(app.confirmations.length, 2);
  assert.equal(app.updates.length, 0);
});

test("demanda permite registrar e reabrir com data de conclusão", async () => {
  const app = setup({
    access: true, config: { modalidade: "assessoria" },
    demands: [{ id: 1, tenant_id: "tenant", titulo: "Atividade", status: "Em andamento",
      recebido_em: "2026-06-01T12:00:00Z", versao: 0 }],
  });
  await tick();
  app.window.LMCAssessoria.editDemand(1);
  const status = app.elements.get("ass-status");
  const conclusion = app.elements.get("ass-concluido_em");
  status.value = "Concluída";
  status.click();
  assert.equal(conclusion.disabled, false);
  const form = app.elements.get("form");
  form.querySelector = () => ({ disabled: false });
  form.testValues = { titulo: "Atividade", recebido_em: "2026-06-01T12:00", status: "Concluída",
    concluido_em: "2026-06-02T15:30", prazo: "", execucao_em: "", inicio: "", termino: "" };
  await form.onsubmit({ preventDefault() {} });
  assert.equal(app.updates[0].patch.concluido_em, new Date("2026-06-02T15:30").toISOString());
  app.window.LMCAssessoria.editDemand(1);
  status.value = "Em andamento";
  status.click();
  assert.equal(conclusion.disabled, true);
  form.testValues = { ...form.testValues, status: "Em andamento" };
  delete form.testValues.concluido_em;
  await form.onsubmit({ preventDefault() {} });
  assert.equal(app.updates[1].patch.concluido_em, null);
});

test("edições com conflito exigem confirmação antes de salvar", async () => {
  const app = setup({
    access: true, config: { modalidade: "assessoria" }, confirmResult: false,
    demands: [{ id: 1, tenant_id: "tenant", titulo: "Atividade", status: "Programada",
      recebido_em: "2026-06-01T12:00:00Z", execucao_em: "2026-06-02", inicio: "09:00", termino: "10:00", versao: 0 }],
    followups: [{ id: "f1", tenant_id: "tenant", demanda_id: 1, proximo_em: "2026-06-02",
      horario: "11:00", assunto: "Retorno", status: "Pendente", versao: 0 }],
  });
  await tick();
  app.window.LMCAssessoria.editDemand(1);
  const form = app.elements.get("form");
  form.querySelector = () => ({ disabled: false });
  form.testValues = { titulo: "Atividade", recebido_em: "2026-06-01T12:00", status: "Programada",
    prazo: "", execucao_em: "2026-06-02", inicio: "10:30", termino: "11:30" };
  await form.onsubmit({ preventDefault() {} });
  app.window.LMCAssessoria.editFollowup(1, "f1");
  form.testValues = { proximo_em: "2026-06-02", horario: "09:30", status: "Pendente" };
  await form.onsubmit({ preventDefault() {} });
  assert.equal(app.confirmations.length, 2);
  assert.equal(app.updates.length, 0);
});

test("edição preserva segundos da data de conclusão e rejeita data inválida", async () => {
  const concluded = "2026-06-02T15:30:45.123Z";
  const app = setup({
    access: true, config: { modalidade: "assessoria" },
    demands: [{ id: 1, tenant_id: "tenant", titulo: "Atividade", status: "Concluída",
      recebido_em: "2026-06-01T12:00:00Z", concluido_em: concluded, versao: 0 }],
  });
  await tick();
  app.window.LMCAssessoria.editDemand(1);
  const form = app.elements.get("form");
  form.querySelector = () => ({ disabled: false });
  const local = new Date(concluded);
  const localValue = `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, "0")}-${String(local.getDate()).padStart(2, "0")}T${String(local.getHours()).padStart(2, "0")}:${String(local.getMinutes()).padStart(2, "0")}`;
  form.testValues = { titulo: "Atividade", recebido_em: "2026-06-01T12:00", status: "Concluída",
    concluido_em: localValue, prazo: "", execucao_em: "", inicio: "", termino: "" };
  await form.onsubmit({ preventDefault() {} });
  assert.equal(app.updates[0].patch.concluido_em, concluded);
  app.window.LMCAssessoria.editDemand(1);
  form.testValues.concluido_em = "2026-02-30T15:30";
  await form.onsubmit({ preventDefault() {} });
  assert.match(app.alerts.at(-1), /conclusão válidos/);
  assert.equal(app.updates.length, 1);
});

test("relatório mensal usa datas correspondentes e separa contratantes", async () => {
  const app = setup({
    clock: new Date(2026, 5, 15, 12).getTime(), access: true, config: { modalidade: "assessoria" },
    demands: [
      { id: 1, tenant_id: "tenant", titulo: "<Nova>", status: "Em andamento", recebido_em: new Date(2026, 5, 3, 12).toISOString() },
      { id: 2, tenant_id: "tenant", titulo: "Concluída antes", status: "Concluída", recebido_em: new Date(2026, 4, 3, 12).toISOString(), concluido_em: new Date(2026, 5, 7, 12).toISOString() },
      { id: 3, tenant_id: "other", titulo: "Outra empresa", status: "Recebida", recebido_em: new Date(2026, 5, 3, 12).toISOString() },
    ],
    followups: [
      { id: "f1", tenant_id: "tenant", demanda_id: 1, proximo_em: "2026-06-05", status: "Pendente" },
      { id: "f2", tenant_id: "tenant", demanda_id: 1, proximo_em: "2026-05-05", status: "Pendente" },
    ],
    times: [
      { id: "t1", tenant_id: "tenant", demanda_id: 1, data: "2026-06-02", minutos: 90 },
      { id: "t2", tenant_id: "tenant", demanda_id: 1, data: "2026-05-02", minutos: 30 },
    ],
  });
  await tick();
  app.window.LMCAssessoria.open();
  app.window.LMCAssessoria.section("Relatórios");
  let html = app.elements.get("view").innerHTML;
  assert.match(html, /Recebidas no mês<\/b><div class="metric">1/);
  assert.match(html, /Concluídas no mês<\/b><div class="metric">1/);
  assert.match(html, /Follow-ups com data no mês<\/b><div class="metric">1/);
  assert.match(html, /Horas trabalhadas no mês<\/b><div class="metric">1h 30min/);
  assert.match(html, /&lt;Nova&gt;/);
  assert.match(html, /Concluída antes/);
  assert.doesNotMatch(html, /Outra empresa/);
  app.window.LMCAssessoria.reportMonth("2026-05");
  html = app.elements.get("view").innerHTML;
  assert.match(html, /Horas trabalhadas no mês<\/b><div class="metric">0h 30min/);
  assert.doesNotMatch(html, /&lt;Nova&gt;/);
  app.window.LMCAssessoria.reportMonth("2026-13");
  assert.match(app.alerts.at(-1), /mês válido/);
  assert.match(app.elements.get("view").innerHTML, /2026-05/);
});

test("relatórios respeitam os módulos desativados", async () => {
  const app = setup({
    access: true, config: { modalidade: "assessoria", modulos: { demandas: false, followups: false, tempos: false } },
    demands: [{ id: 1, tenant_id: "tenant", titulo: "Oculta", status: "Recebida", recebido_em: new Date().toISOString() }],
  });
  await tick();
  app.window.LMCAssessoria.open();
  app.window.LMCAssessoria.section("Relatórios");
  const html = app.elements.get("view").innerHTML;
  assert.match(html, /Central de Demandas está desativada/);
  assert.doesNotMatch(html, /Oculta|Follow-ups com data no mês|Horas trabalhadas no mês/);
  app.records.assessoria_config[0].modulos.relatorios = false;
  await app.window.LMCAssessoria.tenantChanged();
  app.window.LMCAssessoria.section("Relatórios");
  assert.match(app.alerts.at(-1), /desativado/);
});

test("documentos privados permitem envio, download e exclusão sem misturar anexos", async () => {
  const files = ["tenant/1_00000000-0000-4000-8000-000000000301_YW5leG8ucGRm"];
  const app = setup({ access: true, config: { modalidade: "assessoria" }, files });
  await tick();
  app.window.LMCAssessoria.open();
  app.window.LMCAssessoria.section("Documentos");
  await tick();
  assert.match(app.elements.get("view").innerHTML, /Nenhum documento cadastrado/);
  const form = app.context.document.getElementById("ass-document-form");
  form.elements = { namedItem: () => ({ files: [{ name: "<contrato>.pdf", type: "application/pdf", size: 12 }] }) };
  form.querySelector = () => ({ disabled: false });
  await app.window.LMCAssessoria.uploadDocument({ preventDefault() {}, target: form });
  assert.match(app.elements.get("view").innerHTML, /&lt;contrato&gt;\.pdf/);
  assert.doesNotMatch(app.elements.get("view").innerHTML, /anexo\.pdf/);
  await app.window.LMCAssessoria.downloadDocument(0);
  assert.equal(app.operations.at(-1).action, "download");
  assert.equal(app.operations.at(-1).seconds, 60);
  app.window.LMCAssessoria.section("Documentos");
  await tick();
  await app.window.LMCAssessoria.deleteDocument(0);
  assert.equal(files.length, 1);
  assert.match(app.elements.get("view").innerHTML, /Nenhum documento cadastrado/);
});

test("documentos informam falha de listagem e respeitam módulo desativado", async () => {
  const app = setup({ access: true, config: { modalidade: "assessoria" }, storageError: { message: "falha de teste" } });
  await tick();
  app.window.LMCAssessoria.open();
  app.window.LMCAssessoria.section("Documentos");
  await tick();
  assert.match(app.elements.get("view").innerHTML, /Não foi possível carregar os documentos: falha de teste/);
  app.records.assessoria_config[0].modulos = { documentos: false };
  await app.window.LMCAssessoria.tenantChanged();
  app.window.LMCAssessoria.section("Documentos");
  assert.match(app.alerts.at(-1), /desativado/);
});

test("série mensal sem fim aparece uma vez e ignora meses sem o dia", async () => {
  const app = setup({
    access: true, config: { modalidade: "assessoria" },
    demands: [{ id: 1, tenant_id: "tenant", titulo: "Reunião mensal", status: "Programada",
      execucao_em: "2026-01-31", inicio: "09:00", termino: "10:00" }],
    series: [{ id: "s1", tenant_id: "tenant", demanda_id: 1, frequencia: "Mensal",
      inicio_em: "2026-01-31", fim_em: null, inicio: "09:00", termino: "10:00", versao: 0 }],
  });
  await tick();
  app.window.LMCAssessoria.open();
  app.window.LMCAssessoria.section("Agenda operacional");
  app.window.LMCAssessoria.calendarSelect("2026-02-28");
  assert.doesNotMatch(app.elements.get("view").innerHTML, /<strong>Reunião mensal<\/strong>/);
  app.window.LMCAssessoria.calendarSelect("2028-03-31");
  assert.equal((app.elements.get("view").innerHTML.match(/<strong>Reunião mensal<\/strong>/g) || []).length, 1);
  app.window.LMCAssessoria.openOccurrence(0);
  assert.match(app.getModal(), /Editar esta ocorrência/);
  assert.match(app.getModal(), /Editar série/);
});

test("ocorrência movida aparece na data nova; cancelada deixa de aparecer", async () => {
  const app = setup({
    access: true, config: { modalidade: "assessoria" },
    demands: [{ id: 1, tenant_id: "tenant", titulo: "Reunião", status: "Programada", execucao_em: "2026-06-01" }],
    series: [{ id: "s1", tenant_id: "tenant", demanda_id: 1, frequencia: "Semanal",
      inicio_em: "2026-06-01", fim_em: null, inicio: "09:00", termino: "10:00", versao: 0 }],
    occurrences: [
      { id: "o1", tenant_id: "tenant", serie_id: "s1", original_em: "2026-06-08", data: "2026-06-10",
        inicio: "11:00", termino: "12:00", cancelada: false, versao: 0 },
      { id: "o2", tenant_id: "tenant", serie_id: "s1", original_em: "2026-06-15", data: "2026-06-15",
        inicio: "09:00", termino: "10:00", cancelada: true, versao: 0 },
    ],
  });
  await tick();
  app.window.LMCAssessoria.open();
  app.window.LMCAssessoria.section("Agenda operacional");
  for (const day of ["2026-06-08", "2026-06-15"]) {
    app.window.LMCAssessoria.calendarSelect(day);
    assert.doesNotMatch(app.elements.get("view").innerHTML, /<strong>Reunião<\/strong>/);
  }
  app.window.LMCAssessoria.calendarSelect("2026-06-10");
  assert.match(app.elements.get("view").innerHTML, /11:00 · Recorrência<strong>Reunião/);
  app.window.LMCAssessoria.editOccurrence("s1", "2026-06-08");
  const form = app.elements.get("form");
  form.querySelector = () => ({ disabled: false });
  form.testValues = { data: "2026-06-11", inicio: "13:00", termino: "14:00", situacao: "Ativa" };
  await form.onsubmit({ preventDefault() {} });
  assert.equal(app.records.assessoria_ocorrencias[0].data, "2026-06-11");
  assert.ok(app.updates[0].filters.some(([key, value]) => key === "versao" && value === 0));
  await app.window.LMCAssessoria.restoreOccurrence("o2");
  assert.equal(app.records.assessoria_ocorrencias.length, 1);
  app.window.LMCAssessoria.calendarSelect("2026-06-15");
  assert.match(app.elements.get("view").innerHTML, /<strong>Reunião<\/strong>/);
});

test("série pode ser criada e alterada sem data final", async () => {
  const app = setup({
    access: true, config: { modalidade: "assessoria" },
    demands: [{ id: 1, tenant_id: "tenant", titulo: "Rotina", status: "Programada", execucao_em: "2026-06-01" }],
  });
  await tick();
  app.window.LMCAssessoria.editSeries(1);
  const form = app.elements.get("form");
  form.querySelector = () => ({ disabled: false });
  form.testValues = { frequencia: "Semanal", inicio_em: "2026-06-01", fim_em: "", inicio: "", termino: "" };
  await form.onsubmit({ preventDefault() {} });
  assert.equal(app.records.assessoria_series[0].fim_em, null);
  app.window.LMCAssessoria.editSeries(1);
  form.testValues = { ...form.testValues, frequencia: "Diária" };
  await form.onsubmit({ preventDefault() {} });
  assert.equal(app.records.assessoria_series[0].frequencia, "Diária");
  assert.ok(app.updates[0].filters.some(([key, value]) => key === "versao" && value === 0));
});

test("arrastar recorrência altera apenas ocorrência selecionada", async () => {
  const app = setup({
    access: true, config: { modalidade: "assessoria" },
    demands: [{ id: 1, tenant_id: "tenant", titulo: "Reunião", status: "Programada", execucao_em: "2026-06-01" }],
    series: [{ id: "s1", tenant_id: "tenant", demanda_id: 1, frequencia: "Semanal", inicio_em: "2026-06-01",
      inicio: "09:00", termino: "10:30", versao: 0 }],
  });
  await tick();
  app.window.LMCAssessoria.open();
  app.window.LMCAssessoria.section("Agenda operacional");
  app.window.LMCAssessoria.calendarSelect("2026-06-08");
  const transfer = { value: "", setData(_kind, value) { this.value = value; }, getData() { return this.value; } };
  app.window.LMCAssessoria.calendarDrag({ dataTransfer: transfer }, 0);
  await app.window.LMCAssessoria.calendarDrop({
    preventDefault() {}, dataTransfer: transfer, clientY: 72,
    currentTarget: { getBoundingClientRect: () => ({ top: 0 }) },
  }, "2026-06-09", 8);
  assert.equal(app.records.assessoria_ocorrencias.length, 1);
  assert.equal(app.records.assessoria_ocorrencias[0].original_em, "2026-06-08");
  assert.equal(app.records.assessoria_ocorrencias[0].data, "2026-06-09");
  assert.equal(app.records.assessoria_ocorrencias[0].termino, "10:30");
  assert.equal(app.records.assessoria_series[0].inicio, "09:00");
});

test("agenda geral expande apenas séries do contratante solicitado", async () => {
  const app = setup({
    superadmin: true, access: true, config: { tenant_id: "tenant", modalidade: "assessoria", cor: "#123456" },
    demands: [{ id: 1, tenant_id: "tenant", titulo: "Reunião", status: "Programada", execucao_em: "2026-06-01" }],
    series: [{ id: "s1", tenant_id: "tenant", demanda_id: 1, frequencia: "Semanal", inicio_em: "2026-06-01",
      inicio: "09:00", termino: "10:00", versao: 0 }],
  });
  await tick();
  const data = await app.window.LMCAssessoria.generalCalendar();
  assert.equal(data.events.length, 0);
  const entries = app.window.LMCAssessoria.expandGeneral(data, "tenant", ["2026-06-08", "2026-06-09"]);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].date, "2026-06-08");
  assert.equal(entries[0].demandId, 1);
  assert.equal(app.window.LMCAssessoria.expandGeneral(data, "outra", ["2026-06-08"]).length, 0);
});

test("série respeita data final e conflito com follow-up", async () => {
  const app = setup({
    access: true, config: { modalidade: "assessoria" },
    demands: [{ id: 1, tenant_id: "tenant", titulo: "Atividade", status: "Programada", execucao_em: "2026-06-01" }],
    series: [{ id: "s1", tenant_id: "tenant", demanda_id: 1, frequencia: "Semanal", inicio_em: "2026-06-01",
      fim_em: "2026-06-08", inicio: "09:00", termino: "10:00", versao: 0 }],
    followups: [{ id: "f1", tenant_id: "tenant", demanda_id: 1, proximo_em: "2026-06-08",
      horario: "09:30", assunto: "Retorno", status: "Pendente", versao: 0 }],
  });
  await tick();
  app.window.LMCAssessoria.open();
  app.window.LMCAssessoria.section("Agenda operacional");
  app.window.LMCAssessoria.calendarSelect("2026-06-08");
  assert.match(app.elements.get("view").innerHTML, /Recorrência · Conflito<strong>Atividade/);
  assert.match(app.elements.get("view").innerHTML, /Follow-up · Conflito<strong>Retorno/);
  app.window.LMCAssessoria.calendarSelect("2026-06-15");
  assert.doesNotMatch(app.elements.get("view").innerHTML, /<strong>Atividade<\/strong>/);
});

test("reuniões, demandas e follow-ups têm identificação visual diferente", async () => {
  const app = setup({
    access: true, config: { modalidade: "assessoria", cor: "#123456" },
    demands: [
      { id: 1, tenant_id: "tenant", titulo: "Reunião", categoria: "Reunião corporativa", status: "Programada",
        execucao_em: "2026-06-08", inicio: "09:00", termino: "10:00" },
      { id: 2, tenant_id: "tenant", titulo: "Tarefa", categoria: "Administrativo", status: "Programada",
        execucao_em: "2026-06-08", inicio: "11:00", termino: "12:00" },
    ],
    followups: [{ id: "f1", tenant_id: "tenant", demanda_id: 1, proximo_em: "2026-06-08",
      horario: "13:00", assunto: "Retorno", status: "Pendente" }],
  });
  await tick();
  app.window.LMCAssessoria.open();
  app.window.LMCAssessoria.section("Agenda operacional");
  app.window.LMCAssessoria.calendarSelect("2026-06-08");
  const html = app.elements.get("view").innerHTML;
  assert.match(html, /--event-color:#a66e78;[\s\S]*?09:00 · Reunião<strong>Reunião/);
  assert.match(html, /--event-color:#123456;[\s\S]*?11:00 · Demanda<strong>Tarefa/);
  assert.match(html, /--event-color:#598997;[\s\S]*?13:00 · Follow-up<strong>Retorno/);
});
