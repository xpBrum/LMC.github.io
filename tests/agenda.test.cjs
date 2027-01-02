const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");

function loadApp(options = {}) {
  const html = fs.readFileSync(path.join(__dirname, "..", "LMC.html"), "utf8");
  const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)]
    .map((match) => match[1]).filter((script) => script.trim());
  const elements = new Map();
  const document = {
    getElementById(id) {
      if (!elements.has(id)) {
        elements.set(id, {
          innerHTML: "",
          value: "",
          insertAdjacentHTML(_position, html) { this.innerHTML += html; },
          querySelectorAll: () => [],
          showModal() { this.open = true; },
          close() { this.open = false; },
        });
      }
      return elements.get(id);
    },
  };
  const window = { LMCAuth: { start() {}, save() {}, isSuperadmin: () => true,
    currentTenantId: () => "a", currentTenantName: () => "Empresa A", ...options.auth },
    LMCAssessoria: options.executive };
  class FormData {
    constructor(form) { this.values = form.values; }
    [Symbol.iterator]() { return Object.entries(this.values)[Symbol.iterator](); }
  }
  const context = vm.createContext({ document, window, FormData, crypto: {}, console, alert() {} });
  for (const script of scripts) vm.runInContext(script, context);
  if (options.superAgenda) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "superagenda.js"), "utf8"), context);
  }
  return { context, elements };
}

test("agenda mostra hoje, intervalos separados e horários ocupados", () => {
  const { context } = loadApp();
  assert.equal(vm.runInContext("selectedDay", context), vm.runInContext("iso(new Date())", context));
  const output = vm.runInContext(`(() => {
    D.hours[date.getDay()] = '08:30 - 12:00, 13:30 - 18:30';
    D.events = [
      {date:selectedDay,start:'09:15',end:'10:45',status:'Confirmado',client:'Pessoa',kind:'Atendimento'},
      {date:selectedDay,start:'14:15',end:'15:05',status:'Pendente',kind:'Bloqueio'},
      {date:selectedDay,start:'11:00',end:'11:30',status:'Cancelado'}
    ];
    return agenda();
  })()`, context);
  for (const text of ["08:30 – 09:15", "10:45 – 12:00", "13:30 – 14:15", "15:05 – 18:30", "Pessoa", "14:15 – 15:05"]) {
    assert.ok(output.includes(text), text);
  }
  assert.ok(!output.includes("12:00 – 13:30"));
});

test("calendário navega por mês e modal tem botão de fechar", () => {
  const { context, elements } = loadApp();
  vm.runInContext("pick('2026-01-31'); shiftCalendar(1)", context);
  assert.equal(vm.runInContext("selectedDay", context), "2026-02-01");
  vm.runInContext("show('<h3>Teste</h3>')", context);
  assert.match(elements.get("modal").innerHTML, /aria-label="Fechar"/);
  vm.runInContext("closeM()", context);
  assert.equal(elements.get("dlg").open, false);
});

test("agendamentos mantêm identificador ao serem editados", () => {
  const { context, elements } = loadApp();
  vm.runInContext("$('form')", context);
  const form = elements.get("form");
  form.service = {};
  form.start = {};
  form.duration = {};
  form.end = {};
  form.values = {
    kind: "Bloqueio", date: "2027-01-05", start: "09:00", end: "10:00",
    duration: "60", status: "Pendente", notes: "Compromisso",
  };
  vm.runInContext("eventEdit(-1, '2027-01-05')", context);
  form.onsubmit({ preventDefault() {} });
  const id = vm.runInContext("D.events[0].id", context);
  assert.ok(id);
  form.values.notes = "Alterado";
  vm.runInContext("eventEdit(0)", context);
  form.onsubmit({ preventDefault() {} });
  assert.equal(vm.runInContext("D.events[0].id", context), id);
  assert.equal(vm.runInContext("D.events[0].notes", context), "Alterado");
  vm.runInContext("D.events[0] = {date:'2027-01-05', start:'09:00', end:'10:00'}; eventEdit(0)", context);
  form.onsubmit({ preventDefault() {} });
  assert.ok(vm.runInContext("D.events[0].id", context));
});

test("cadastro de cliente salva os novos campos e permite editar registros antigos", async () => {
  const { context, elements } = loadApp();
  vm.runInContext("D.clients.push({name:'Cliente existente',phone:'123'}); edit('clients', 0)", context);
  const modal = elements.get("modal");
  assert.match(modal.innerHTML, /name="birthDate" type="date"/);
  assert.match(modal.innerHTML, /name="cpf" type="text"/);
  assert.match(modal.innerHTML, /name="occupation" type="text"/);
  assert.match(modal.innerHTML, /name="email" type="email"/);
  const form = elements.get("form");
  form.values = {
    name: "Cliente existente",
    phone: "123",
    birthDate: "1990-05-10",
    cpf: "123.456.789-09",
    occupation: "Professora",
    email: "cliente@example.com",
  };
  await form.onsubmit({ preventDefault() {}, target: form });
  assert.equal(vm.runInContext("D.clients[0].birthDate", context), "1990-05-10");
  assert.equal(vm.runInContext("D.clients[0].cpf", context), "123.456.789-09");
  assert.equal(vm.runInContext("D.clients[0].occupation", context), "Professora");
  assert.equal(vm.runInContext("D.clients[0].email", context), "cliente@example.com");
  vm.runInContext("edit('clients', 0)", context);
  assert.match(modal.innerHTML, /value="1990-05-10"/);
  assert.match(modal.innerHTML, /value="cliente@example.com"/);
});

test("navegação e filtro de serviços funcionam sem a barra de pesquisa", () => {
  const { context, elements } = loadApp();
  vm.runInContext(`D.services.push({name:'Limpeza'}); go('Galeria'); filter(0)`, context);
  assert.equal(vm.runInContext("query", context), "limpeza");
  assert.equal(elements.has("search"), false);
  vm.runInContext("go('Roteiros'); filter(0)", context);
  assert.equal(vm.runInContext("chosen", context), "Limpeza");
  vm.runInContext("chooseRoute(''); go('Leads')", context);
  assert.equal(vm.runInContext("query", context), "");
  assert.equal(elements.has("search"), false);
});

test("menu mantém os nomes e usa ícones monocromáticos acessíveis", () => {
  const { elements } = loadApp();
  const html = elements.get("nav").innerHTML;
  assert.equal((html.match(/<svg /g) || []).length, 10);
  assert.equal((html.match(/aria-hidden="true"/g) || []).length, 10);
  assert.match(html, /stroke="currentColor"/);
  for (const label of ["Visão geral", "Agenda", "Clientes", "Leads", "Serviços e valores",
    "Roteiros", "Galeria", "Gestão interna", "Documentos", "Configurações"]) {
    assert.ok(html.includes(`<span>${label}</span>`), label);
  }
});

test("banner institucional fica na área comum autenticada", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "LMC.html"), "utf8");
  assert.match(html, /<main>[\s\S]*id="lmc-auth-bar"[\s\S]*class="lmc-banner"[\s\S]*src="banner\.jpeg"[\s\S]*id="view"[\s\S]*<\/main>/);
});

test("agenda consolidada filtra empresas, navega e preserva edição da empresa atual", async () => {
  const companies = [
    { id: "a", name: "Empresa A", events: null },
    { id: "b", name: "Empresa B", events: [
      { date: "2026-06-02", start: "09:30", end: "10:30", client: "<Visitante>", status: "Confirmado" },
      { date: "2026-06-06", start: "07:00", end: "08:00", client: "Sábado" },
      { date: "2026-06-02", start: "10:30", end: "11:00", client: "Cancelado", status: "Cancelado" },
    ] },
  ];
  const { context, elements } = loadApp({
    superAgenda: true,
    auth: { currentTenantId: () => "a", loadAgendaCompanies: async () => companies },
  });
  vm.runInContext(`D.events = [{date:'2026-06-02', start:'09:00', end:'10:00', client:'Atual'}];
    pick('2026-06-02'); go('Início')`, context);
  await new Promise((resolve) => setImmediate(resolve));
  let html = elements.get("view").innerHTML;
  assert.match(html, /Empresa A/);
  assert.match(html, /Empresa B/);
  assert.match(html, /&lt;Visitante&gt;/);
  assert.match(html, /Sábado/);
  assert.doesNotMatch(html, />Cancelado</);
  assert.match(html, /left:calc\(50%/);
  vm.runInContext("window.LMCSuperAgenda.filter('b')", context);
  html = elements.get("view").innerHTML;
  assert.doesNotMatch(html.split("</section>")[0], />Atual</);
  assert.match(html, /&lt;Visitante&gt;/);
  vm.runInContext("window.LMCSuperAgenda.open(0)", context);
  assert.match(elements.get("modal").innerHTML, /selecione essa empresa/);
  assert.match(elements.get("modal").innerHTML, /&lt;Visitante&gt;/);
  vm.runInContext("$('form').service={}; $('form').start={}; $('form').duration={}; $('form').end={}", context);
  vm.runInContext("window.LMCSuperAgenda.filter('a'); window.LMCSuperAgenda.open(0)", context);
  assert.match(elements.get("modal").innerHTML, /Editar registro/);
  assert.match(elements.get("modal").innerHTML, /Atual/);
  vm.runInContext("window.LMCSuperAgenda.filter('b')", context);
  vm.runInContext("window.LMCSuperAgenda.view('Mês'); window.LMCSuperAgenda.shift(1)", context);
  assert.equal(vm.runInContext("selectedDay", context), "2026-07-01");
  vm.runInContext("window.LMCSuperAgenda.view('Lista'); window.LMCSuperAgenda.shift(-1)", context);
  assert.match(elements.get("view").innerHTML, /&lt;Visitante&gt;/);
});

test("agenda da empresa mostra somente seus compromissos também para a superadmin", async () => {
  const { context, elements } = loadApp({
    superAgenda: true,
    auth: { currentTenantId: () => "a", loadAgendaCompanies: async () => [
      { id: "a", name: "Empresa A", events: null },
      { id: "b", name: "Empresa B", events: [{ date: "2026-06-02", start: "09:00", client: "Outra empresa" }] },
    ] },
  });
  vm.runInContext(`D.events = [{date:'2026-06-02', start:'10:00', end:'11:00', client:'Empresa atual'}];
    pick('2026-06-02'); go('Início')`, context);
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(elements.get("view").innerHTML, /Outra empresa/);
  vm.runInContext("window.LMCSuperAgenda.filter('b')", context);
  vm.runInContext("go('Agenda')", context);
  assert.match(elements.get("view").innerHTML, /Empresa atual/);
  assert.doesNotMatch(elements.get("view").innerHTML, /Outra empresa|Contratante/);
  assert.match(elements.get("view").innerHTML, /aria-label="Agenda da empresa"/);
  assert.match(elements.get("view").innerHTML, /Disponibilidade e gestão da empresa/);
});

test("agenda de assessoria mostra apenas atividades autorizadas da empresa", () => {
  let opened;
  const { context, elements } = loadApp({
    superAgenda: true,
    auth: { isSuperadmin: () => false },
    executive: {
      legacyAllowed: () => false,
      companyCalendar: () => [{ date: "2026-06-02", start: "09:00", client: "Demanda local", source: "assessoria", demandId: 7 }],
      openFromGeneral: (id) => { opened = id; },
    },
  });
  vm.runInContext(`D.events = [{date:'2026-06-02', start:'10:00', client:'Atendimento desativado'}];
    pick('2026-06-02'); go('Agenda')`, context);
  assert.match(elements.get("view").innerHTML, /Demanda local/);
  assert.doesNotMatch(elements.get("view").innerHTML, /Atendimento desativado|Novo agendamento|Disponibilidade e gestão/);
  vm.runInContext("window.LMCSuperAgenda.open(0)", context);
  assert.equal(opened, 7);
});

test("agenda consolidada mantém consulta quando atendimento da empresa está desativado", async () => {
  const { context, elements } = loadApp({
    superAgenda: true,
    auth: { currentTenantId: () => "a", loadAgendaCompanies: async () => [{ id: "a", name: "Empresa A", events: null }] },
    executive: { legacyAllowed: () => false, generalCalendar: async () => ({ colors: {}, events: [] }) },
  });
  vm.runInContext(`D.events = [{date:'2026-06-02', start:'09:00', end:'10:00', client:'Atual'}];
    pick('2026-06-02'); go('Início')`, context);
  await new Promise((resolve) => setImmediate(resolve));
  const html = elements.get("view").innerHTML;
  assert.match(html, /Atual/);
  assert.doesNotMatch(html, /\+ Novo agendamento|Disponibilidade semanal/);
  vm.runInContext("window.LMCSuperAgenda.open(0)", context);
  assert.match(elements.get("modal").innerHTML, /agenda de atendimento desta empresa está desativada/i);
  assert.doesNotMatch(elements.get("modal").innerHTML, /Editar registro/);
});

test("falha de carregamento é visível e a agenda de administrador não muda", async () => {
  const broken = loadApp({
    superAgenda: true,
    auth: { currentTenantId: () => "a", loadAgendaCompanies: async () => { throw new Error("Falha de rede"); } },
  });
  vm.runInContext("go('Início')", broken.context);
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(broken.elements.get("view").innerHTML, /Falha de rede/);
  assert.match(broken.elements.get("view").innerHTML, /Tentar novamente/);
  assert.doesNotMatch(broken.elements.get("view").innerHTML, /Disponibilidade semanal/);
  const admin = loadApp({ superAgenda: true, auth: { isSuperadmin: () => false } });
  vm.runInContext("go('Agenda')", admin.context);
  assert.match(admin.elements.get("view").innerHTML, /Horários disponíveis/);
  assert.doesNotMatch(admin.elements.get("view").innerHTML, /Contratante/);
  vm.runInContext("go('Início')", admin.context);
  assert.equal(vm.runInContext("page", admin.context), "Agenda");
});

test("agenda consolidada preserva atendimento se a assessoria falhar", async () => {
  const { context, elements } = loadApp({
    superAgenda: true,
    auth: { currentTenantId: () => "a", loadAgendaCompanies: async () => [{ id: "a", name: "Empresa A", events: null }] },
    executive: { generalCalendar: async () => { throw new Error("Assessoria indisponível"); } },
  });
  vm.runInContext(`D.events = [{date:'2026-06-02', start:'09:00', end:'10:00', client:'Atual'}];
    pick('2026-06-02'); go('Início')`, context);
  await new Promise((resolve) => setImmediate(resolve));
  const html = elements.get("view").innerHTML;
  assert.match(html, /Atual/);
  assert.match(html, /Assessoria indisponível/);
  assert.match(html, /compromissos de atendimento continuam disponíveis/);
});

test("resposta antiga não substitui agenda após troca de empresa", async () => {
  let current = "a";
  const pending = [];
  const { context, elements } = loadApp({
    superAgenda: true,
    auth: {
      currentTenantId: () => current,
      loadAgendaCompanies: () => new Promise((resolve) => pending.push(resolve)),
    },
  });

  vm.runInContext("go('Início')", context);
  current = "b";
  vm.runInContext("render()", context);
  pending[1]([{ id: "b", name: "Nova empresa", events: null }]);
  await new Promise((resolve) => setImmediate(resolve));
  pending[0]([{ id: "a", name: "Dados antigos", events: null }]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(elements.get("view").innerHTML, /Nova empresa/);
  assert.doesNotMatch(elements.get("view").innerHTML, /Dados antigos/);
});

test("agenda geral inclui demandas e follow-ups da assessoria sem duplicar registros", async () => {
  let opened;
  const app = loadApp({
    superAgenda: true,
    auth: { currentTenantId: () => "a", loadAgendaCompanies: async () => [{ id: "a", name: "Empresa A", events: null }] },
    executive: {
      generalCalendar: async () => ({ colors: { a: "#123456" }, events: [
        { tenantId: "a", source: "assessoria", demandId: 7, date: "2026-06-02", start: "09:00", end: "10:00", client: "Demanda", kind: "Demanda" },
        { tenantId: "a", source: "assessoria", demandId: 7, date: "2026-06-02", start: "", end: "", client: "Retorno", kind: "Follow-up" },
      ] }),
      openFromGeneral: (id) => { opened = id; },
    },
  });
  vm.runInContext("pick('2026-06-02'); go('Início')", app.context);
  await new Promise((resolve) => setImmediate(resolve));
  const html = app.elements.get("view").innerHTML.split("</section>")[0];
  assert.match(html, /Sem horário definido/);
  assert.match(html, /Retorno/);
  assert.match(html, /#123456/);
  assert.equal((html.match(/<strong>Demanda<\/strong>/g) || []).length, 1);
  vm.runInContext("window.LMCSuperAgenda.open(0)", app.context);
  assert.equal(opened, 7);
});

test("agenda geral expande séries ao mudar de período", async () => {
  const app = loadApp({
    superAgenda: true,
    auth: { currentTenantId: () => "a", loadAgendaCompanies: async () => [{ id: "a", name: "Empresa A", events: null }] },
    executive: {
      generalCalendar: async () => ({ colors: { a: "#123456" }, events: [] }),
      expandGeneral: (_data, tenant, days) => days.includes("2026-06-09")
        ? [{ tenantId: tenant, source: "assessoria", demandId: 7, date: "2026-06-09", start: "09:00", end: "10:00", client: "Ocorrência", kind: "Recorrência" }]
        : [],
    },
  });
  vm.runInContext("pick('2026-06-02'); go('Início'); window.LMCSuperAgenda.view('Dia')", app.context);
  await new Promise((resolve) => setImmediate(resolve));
  assert.doesNotMatch(app.elements.get("view").innerHTML, /<strong>Ocorrência<\/strong>/);
  vm.runInContext("window.LMCSuperAgenda.day('2026-06-09')", app.context);
  assert.match(app.elements.get("view").innerHTML, /<strong>Ocorrência<\/strong>/);
});
