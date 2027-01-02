(() => {
  const previousRender = render;
  const statuses = ["Recebida", "Programada", "Em andamento", "Aguardando terceiros",
    "Aguardando contratante", "Aguardando aprovação", "Aguardando pagamento", "Concluída", "Cancelada"];
  const followupStatuses = ["Pendente", "Contato realizado", "Aguardando retorno", "Respondido",
    "Reprogramado", "Concluído", "Cancelado"];
  const tripStatuses = ["Em planejamento", "Confirmada", "Em andamento", "Concluída", "Cancelada"];
  const routineFrequencies = ["Diária", "Semanal", "Quinzenal", "Mensal", "Trimestral", "Anual", "Sob demanda"];
  const routineStatuses = ["Ativa", "Pausada", "Concluída"];
  const executiveModules = [
    ["agenda", "Agenda operacional"], ["demandas", "Central de demandas"], ["followups", "Follow-ups"],
    ["viagens", "Viagens"], ["rotinas", "Rotinas administrativas"], ["tempos", "Horas trabalhadas"], ["categorias", "Categorias"],
    ["checklists", "Checklists"], ["contatos", "Contatos"], ["documentos", "Documentos"], ["manual", "Manual do contratante"],
    ["relatorios", "Relatórios"], ["icloud", "Acesso ao iCloud"],
  ];
  const legacyModules = [
    ["atAgenda", "Agenda"], ["atClientes", "Clientes"], ["atLeads", "Leads"],
    ["atServicos", "Serviços e valores"], ["atRoteiros", "Roteiros"], ["atGaleria", "Galeria"],
    ["atGestaoInterna", "Gestão interna"], ["atDocumentos", "Documentos"],
  ];
  let state;
  let generation = 0;
  let section = "Visão geral";
  let calendarMode = "Semana";
  let calendarDay = "";
  let calendarCategory = "";
  let calendarStatus = "";
  let calendarEntries = [];
  let draggedEntry = null;
  let attachments = [];
  let attachmentDemand = null;
  let demandView = 0;
  let timeMonth = "";
  let reportMonth = "";
  let documentRequest = 0;

  const attachmentTypes = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp",
    "text/plain", "text/csv", "application/msword", "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"]);

  const db = () => window.LMCAuth.assessoriaClient();
  const current = () => window.LMCAuth.currentTenantId();
  const superadmin = () => window.LMCAuth.isSuperadmin();
  const value = (item, key) => esc(item?.[key] ?? "");
  const options = (values, selected) => values.map((entry) =>
    `<option value="${esc(entry)}"${entry === selected ? " selected" : ""}>${esc(entry)}</option>`).join("");
  const field = (name, label, item, type = "text") =>
    `<label for="ass-${name}">${esc(label)}</label><input id="ass-${name}" name="${name}" type="${type}" value="${value(item, name)}">`;
  const textArea = (name, label, item) =>
    `<label for="ass-${name}">${esc(label)}</label><textarea id="ass-${name}" name="${name}">${value(item, name)}</textarea>`;
  const select = (name, label, values, selected) =>
    `<label for="ass-${name}">${esc(label)}</label><select id="ass-${name}" name="${name}">${options(values, selected)}</select>`;
  const enabled = () => state?.config && state.config.modalidade !== "atendimento" && state.access;
  const flag = (config, key) => !Object.prototype.hasOwnProperty.call(config?.modulos || {}, key)
    || config.modulos[key] === true;
  const can = (key) => !!enabled() && flag(state.config, key);
  const requireModule = (key) => can(key) || (alert("Este módulo está desativado para o contratante."), false);
  const legacyAllowed = (key) => !!state && !state.loading &&
    (!state.config || (state.config.modalidade !== "assessoria" && flag(state.config, key)));

  function updateLegacyNavigation() {
    const buttons = document.getElementById("nav")?.querySelectorAll("button") || [];
    for (const button of buttons) {
      const module = legacyModules.find(([, label]) => button.textContent.trim() === label);
      if (module) button.hidden = !legacyAllowed(module[0]) && !(module[0] === "atAgenda" && can("agenda"));
    }
  }

  function reset() {
    generation++;
    state = null;
    section = "Visão geral";
    calendarEntries = [];
    draggedEntry = null;
    attachments = [];
    attachmentDemand = null;
    demandView++;
    documentRequest++;
    timeMonth = "";
    reportMonth = "";
    tripFilter = "";
    calendarCategory = "";
    calendarStatus = "";
    const nav = document.getElementById("assessoria-nav");
    if (nav) nav.hidden = true;
    updateLegacyNavigation();
  }

  async function tenantChanged() {
    reset();
    const tenantId = current();
    if (!tenantId) return;
    const request = generation;
    state = { tenantId, loading: true, config: null, access: false, demands: [], followups: [], categories: [], models: [], checklist: [], times: [], trips: [], contacts: [], routines: [], manualSections: [], series: [], occurrences: [], documents: null, documentsError: "", error: "" };
    const nav = document.getElementById("assessoria-nav");
    if (nav) nav.hidden = !superadmin();
    render();
    try {
      const [config, access] = await Promise.all([
        db().from("assessoria_config").select("*").eq("tenant_id", tenantId).maybeSingle(),
        db().rpc("pode_acessar_assessoria", { p_tenant: tenantId }),
      ]);
      if (request !== generation || current() !== tenantId) return;
      if (config.error) throw config.error;
      state.config = config.data;
      if (access.error) throw access.error;
      state.access = access.data === true;
      if (nav) nav.hidden = !(superadmin() || enabled());
      if (enabled()) await loadData(request);
    } catch (error) {
      if (request !== generation) return;
      state.error = `Não foi possível carregar a assessoria: ${error.message}`;
      if (!superadmin()) console.error(state.error);
    }
    if (request !== generation) return;
    state.loading = false;
    render();
  }

  async function loadData(request = generation) {
    const tenantId = state.tenantId;
    const records = await Promise.all([
      fetchRows("assessoria_demandas", "id", tenantId, request, false),
      fetchRows("assessoria_followups", "proximo_em", tenantId, request),
      fetchRows("assessoria_categorias", "nome", tenantId, request),
      fetchRows("assessoria_modelos", "nome", tenantId, request),
      fetchRows("assessoria_checklist", "posicao", tenantId, request),
      fetchRows("assessoria_tempos", "data", tenantId, request, false),
      fetchRows("assessoria_viagens", "titulo", tenantId, request),
      fetchRows("assessoria_contatos", "nome", tenantId, request),
      fetchRows("assessoria_rotinas", "titulo", tenantId, request),
      fetchRows("assessoria_manual", "titulo", tenantId, request),
      fetchRows("assessoria_series", "inicio_em", tenantId, request),
      fetchRows("assessoria_ocorrencias", "data", tenantId, request),
    ]);
    if (request !== generation || tenantId !== current()) return;
    [state.demands, state.followups, state.categories, state.models, state.checklist, state.times, state.trips, state.contacts, state.routines, state.manualSections, state.series, state.occurrences] = records;
  }

  async function fetchRows(table, order, tenantId, request, ascending = true, demandId = null) {
    const result = [];
    for (let offset = 0; ; offset += 500) {
      let query = db().from(table).select("*").eq("tenant_id", tenantId);
      if (demandId !== null) query = query.eq("demanda_id", demandId);
      query = query.order(order, { ascending });
      if (order !== "id") query = query.order("id");
      const { data, error } = await query.range(offset, offset + 499);
      if (error) throw error;
      if (request !== generation || tenantId !== current()) return [];
      result.push(...data);
      if (data.length < 500) return result;
    }
  }

  async function generalCalendar() {
    if (!superadmin()) throw new Error("A agenda geral está disponível apenas para a superadmin.");
    async function readAll(table, columns, key = "id") {
      const result = [];
      for (let offset = 0; ; offset += 500) {
        const { data, error } = await db().from(table).select(columns).order(key).range(offset, offset + 499);
        if (error) throw error;
        result.push(...data);
        if (data.length < 500) return result;
      }
    }
    const [demands, followups, configs, series, occurrences] = await Promise.all([
      readAll("assessoria_demandas", "id,tenant_id,titulo,status,execucao_em,inicio,termino,categoria"),
      readAll("assessoria_followups", "id,tenant_id,demanda_id,assunto,status,proximo_em,horario"),
      readAll("assessoria_config", "tenant_id,modalidade,cor,modulos", "tenant_id"),
      readAll("assessoria_series", "*"),
      readAll("assessoria_ocorrencias", "*"),
    ]);
    const configByTenant = Object.fromEntries(configs.map((config) => [config.tenant_id, config]));
    const colors = Object.fromEntries(configs.filter((c) => c.modalidade !== "atendimento").map((c) => [c.tenant_id, c.cor]));
    const events = [
      ...demands.filter((d) => colors[d.tenant_id] && d.execucao_em && !["Concluída", "Cancelada"].includes(d.status) &&
        !series.some((s) => s.tenant_id === d.tenant_id && s.demanda_id === d.id)).map((d) => ({
        tenantId: d.tenant_id, date: d.execucao_em, start: d.inicio?.slice(0, 5) || "",
        end: d.termino?.slice(0, 5) || "", client: d.titulo, kind: "Demanda",
        status: d.status, source: "assessoria", demandId: d.id,
      })),
      ...followups.filter((f) => colors[f.tenant_id] && flag(configByTenant[f.tenant_id], "followups") &&
        !["Concluído", "Cancelado"].includes(f.status)).map((f) => ({
        tenantId: f.tenant_id, date: f.proximo_em, start: f.horario?.slice(0, 5) || "",
        end: "", client: f.assunto || "Follow-up", kind: "Follow-up",
        status: f.status, source: "assessoria", demandId: f.demanda_id,
      })),
    ];
    return { events, colors, series: series.filter((s) => colors[s.tenant_id]), occurrences, demands };
  }

  function recurrenceMatches(series, day) {
    if (!day || day < series.inicio_em || (series.fim_em && day > series.fim_em)) return false;
    if (series.frequencia === "Diária") return true;
    if (series.frequencia === "Semanal") return (Date.parse(`${day}T00:00:00Z`) - Date.parse(`${series.inicio_em}T00:00:00Z`)) % (7 * 86400000) === 0;
    return series.frequencia === "Mensal" && day.slice(-2) === series.inicio_em.slice(-2);
  }

  function expandRecurrences(series, occurrences, demands, days) {
    const visible = new Set(days);
    const demandsById = new Map(demands.map((d) => [`${d.tenant_id}:${d.id}`, d]));
    const bySeries = new Map();
    for (const occurrence of occurrences) {
      if (!bySeries.has(occurrence.serie_id)) bySeries.set(occurrence.serie_id, new Map());
      bySeries.get(occurrence.serie_id).set(occurrence.original_em, occurrence);
    }
    return series.flatMap((s) => {
      const demand = demandsById.get(`${s.tenant_id}:${s.demanda_id}`);
      if (!demand || ["Concluída", "Cancelada"].includes(demand.status)) return [];
      const changes = bySeries.get(s.id) || new Map();
      const originals = new Set([...days, ...[...changes.values()].filter((o) => visible.has(o.data)).map((o) => o.original_em)]);
      return [...originals].filter((day) => recurrenceMatches(s, day)).flatMap((day) => {
        const change = changes.get(day);
        const actual = change?.data || day;
        if (change?.cancelada || !visible.has(actual)) return [];
        return [{ tenantId: s.tenant_id, day: actual, start: (change ? change.inicio : s.inicio)?.slice(0, 5),
          end: (change ? change.termino : s.termino)?.slice(0, 5), label: demand.titulo, demandId: demand.id,
          kind: "Recorrência", status: statusLabel(demand.status), rawStatus: demand.status, category: demand.categoria || "",
          id: `${s.id}:${day}`, seriesId: s.id, original: day, version: s.versao }];
      });
    });
  }

  function expandGeneral(data, tenantId, days) {
    return expandRecurrences((data.series || []).filter((s) => s.tenant_id === tenantId),
      data.occurrences || [], data.demands || [], days).map((entry) => ({
      tenantId, date: entry.day, start: entry.start || "", end: entry.end || "", client: entry.label,
      kind: entry.kind, status: entry.rawStatus, source: "assessoria", demandId: entry.demandId,
    }));
  }

  function statusLabel(status) {
    return status === "Aguardando contratante" ? `Aguardando ${window.LMCAuth.currentTenantName()}` : status;
  }

  function isLate(demand) {
    return !!demand.prazo && !["Concluída", "Cancelada"].includes(demand.status)
      && new Date(demand.prazo).getTime() < Date.now();
  }

  function showDate(date) {
    if (!date) return "—";
    const parsed = new Date(date.length === 10 ? `${date}T12:00:00` : date);
    return Number.isNaN(parsed.getTime()) ? "Data inválida" : parsed.toLocaleString("pt-BR",
      date.length === 10 ? { dateStyle: "short" } : { dateStyle: "short", timeStyle: "short" });
  }

  function validDay(value) {
    if (!value) return false;
    const date = new Date(`${value}T12:00:00`);
    return !Number.isNaN(date.getTime()) && iso(date) === value;
  }

  function duration(minutes) {
    return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}min`;
  }

  function timesForMonth(month) {
    return state.times.filter((entry) => entry.data.startsWith(`${month}-`));
  }

  function hasUndatedTime() {
    return state.demands.some((demand) => demand.minutos > 0);
  }

  function dashboard() {
    const demands = state.demands;
    const today = iso(new Date());
    const now = Date.now();
    const delayed = state.followups.filter((f) =>
      f.proximo_em < today && !["Concluído", "Cancelado", "Reprogramado"].includes(f.status));
    const tiles = [
      ["Demandas recebidas", demands.filter((d) => d.status === "Recebida").length, "Recebida"],
      ["Em andamento", demands.filter((d) => d.status === "Em andamento").length, "Em andamento"],
      ["Concluídas", demands.filter((d) => d.status === "Concluída").length, "Concluída"],
      ["Atrasadas", demands.filter(isLate).length, "atrasada"],
      ["Aguardando retorno", demands.filter((d) => d.status === "Aguardando terceiros").length, "Aguardando terceiros"],
      ["Aguardando aprovação", demands.filter((d) => d.status === "Aguardando aprovação").length, "Aguardando aprovação"],
    ].filter(() => can("demandas"));
    if (can("followups")) tiles.push(
      ["Follow-ups do dia", state.followups.filter((f) => f.proximo_em === today && !["Concluído", "Cancelado"].includes(f.status)).length, "followups-hoje"],
      ["Follow-ups atrasados", delayed.length, "followups-atrasados"],
    );
    if (can("viagens")) tiles.push(["Viagens em planejamento", state.trips.filter((trip) => trip.status === "Em planejamento").length, "viagens-planejamento"]);
    const recurringUpcoming = state.series.flatMap((series) => {
      const start = series.inicio_em > today ? series.inicio_em : today;
      const date = new Date(`${start}T12:00:00`);
      const days = Array.from({ length: 62 }, (_, index) =>
        iso(new Date(date.getFullYear(), date.getMonth(), date.getDate() + index, 12)));
      for (const occurrence of state.occurrences) {
        if (occurrence.serie_id === series.id && occurrence.data >= today) days.push(occurrence.data);
      }
      return expandRecurrences([series], state.occurrences, demands, days).map((entry) =>
        ({ day: entry.day, time: entry.start || "", end: entry.end || "", label: entry.label, kind: entry.kind, id: entry.demandId }));
    });
    const upcoming = [
      ...demands.filter((d) => d.execucao_em >= today && !["Concluída", "Cancelada"].includes(d.status) &&
        !state.series.some((s) => s.demanda_id === d.id))
        .map((d) => ({ day: d.execucao_em, time: d.inicio?.slice(0, 5) || "", end: d.termino?.slice(0, 5) || "", label: d.titulo, kind: "Demanda", id: d.id })),
      ...state.followups.filter((f) => can("followups") && f.proximo_em >= today && !["Concluído", "Cancelado"].includes(f.status))
        .map((f) => ({ day: f.proximo_em, time: f.horario?.slice(0, 5) || "", label: f.assunto || "Follow-up", kind: "Follow-up", id: f.demanda_id })),
      ...recurringUpcoming,
    ].filter((activity) => activity.day !== today || !activity.time
      || new Date(`${activity.day}T${activity.end || activity.time}`).getTime() >= now)
      .sort((a, b) => a.day.localeCompare(b.day) || (a.time || "99:99").localeCompare(b.time || "99:99"));
    const deadlines = demands.filter((d) => d.prazo && !["Concluída", "Cancelada"].includes(d.status)
      && new Date(d.prazo).getTime() >= now)
      .sort((a, b) => new Date(a.prazo) - new Date(b.prazo));
    const monthlyMinutes = timesForMonth(today.slice(0, 7)).reduce((total, entry) => total + entry.minutos, 0);
    return `<h3>Visão geral</h3><div class="grid">${tiles.map(([label, count, filter]) =>
      `<button type="button" class="panel" onclick="LMCAssessoria.filter('${filter}')"><b>${esc(label)}</b><div class="metric">${count}</div></button>`).join("")}
      ${can("tempos") ? `<button type="button" class="panel" onclick="LMCAssessoria.showTimeMonth()"><b>Horas trabalhadas no mês</b><div class="metric">${duration(monthlyMinutes)}</div></button>` : ""}</div>
      ${can("tempos") && hasUndatedTime() ? '<p class="note">Tempos anteriores sem data não estão incluídos nas horas mensais.</p>' : ""}
      ${can("agenda") ? `<h3>Próximas atividades</h3>${upcoming.map((activity) =>
        `<div class="panel"><button type="button" onclick="LMCAssessoria.openDemand(${activity.id})">${esc(activity.label)}</button> · ${esc(activity.kind)} · ${esc(showDate(activity.day))}${activity.time ? ` ${esc(activity.time)}` : " · Sem horário"}</div>`).join("") || "<p>Nenhuma atividade futura.</p>"}
      ` : ""}
      ${can("demandas") ? `<h3>Próximos prazos</h3>${deadlines.map((d) =>
        `<div class="panel"><button type="button" onclick="LMCAssessoria.openDemand(${d.id})">${value(d, "titulo")}</button> · ${esc(showDate(d.prazo))}</div>`).join("") || "<p>Nenhum prazo futuro.</p>"}` : ""}`;
  }

  let demandFilter = "";
  let followupFilter = "";
  let tripFilter = "";
  function demands() {
    const shown = state.demands.filter((d) => !demandFilter ||
      (demandFilter === "atrasada" ? isLate(d) : d.status === demandFilter));
    return `<div class="row between"><h3>Central de demandas</h3><button class="primary" type="button" onclick="LMCAssessoria.editDemand()">+ Nova demanda</button></div>
      <label for="ass-filter">Situação</label><select id="ass-filter" onchange="LMCAssessoria.filter(this.value)">
      <option value="">Todas</option><option value="atrasada"${demandFilter === "atrasada" ? " selected" : ""}>Atrasadas</option>${statuses.map((s) =>
        `<option value="${esc(s)}"${demandFilter === s ? " selected" : ""}>${esc(statusLabel(s))}</option>`).join("")}</select>
      <div class="scroll"><table><thead><tr><th>Nº</th><th>Demanda</th><th>Categoria</th><th>Prazo</th><th>Situação</th><th></th></tr></thead><tbody>${shown.map((d) =>
        `<tr><td>${d.id}</td><td>${value(d, "titulo")}</td><td>${value(d, "categoria")}</td><td>${esc(showDate(d.prazo))}</td><td>${esc(statusLabel(d.status))}${isLate(d) ? " · Atrasada" : ""}</td><td><button type="button" onclick="LMCAssessoria.openDemand(${d.id})">Abrir</button></td></tr>`).join("") || '<tr><td colspan="6">Nenhuma demanda encontrada.</td></tr>'}</tbody></table></div>`;
  }

  function followups() {
    const today = iso(new Date());
    const active = state.followups.filter((f) => !followupFilter || (followupFilter === "hoje"
      ? f.proximo_em === today && !["Concluído", "Cancelado"].includes(f.status)
      : f.proximo_em < today && !["Concluído", "Cancelado", "Reprogramado"].includes(f.status)));
    return `<h3>Follow-ups</h3><p class="muted">Cadastre acompanhamentos na demanda correspondente.</p>
      <label for="ass-followup-filter">Período</label><select id="ass-followup-filter" onchange="LMCAssessoria.followupFilter(this.value)">
      ${[["", "Todos"], ["hoje", "Hoje"], ["atrasados", "Atrasados"]].map(([key, label]) => `<option value="${key}"${key === followupFilter ? " selected" : ""}>${label}</option>`).join("")}</select>
      <div class="scroll"><table><thead><tr><th>Data</th><th>Responsável</th><th>Assunto</th><th>Situação</th><th>Demanda</th></tr></thead><tbody>${active.map((f) =>
      `<tr><td>${esc(showDate(f.proximo_em))}${f.horario ? ` ${esc(f.horario.slice(0, 5))}` : ""}</td><td>${value(f, "responsavel")}</td><td>${value(f, "assunto")}</td><td>${value(f, "status")}</td><td><button type="button" onclick="LMCAssessoria.openDemand(${f.demanda_id})">#${f.demanda_id}</button></td></tr>`).join("") || '<tr><td colspan="5">Nenhum follow-up cadastrado.</td></tr>'}</tbody></table></div>`;
  }

  function workTimes() {
    if (!timeMonth) timeMonth = iso(new Date()).slice(0, 7);
    const entries = timesForMonth(timeMonth).sort((a, b) => b.data.localeCompare(a.data) || a.id.localeCompare(b.id));
    const total = entries.reduce((sum, entry) => sum + entry.minutos, 0);
    return `<h3>Horas trabalhadas</h3><label for="ass-time-month">Mês</label><input id="ass-time-month" type="month" value="${esc(timeMonth)}" onchange="LMCAssessoria.timeMonth(this.value)">
      <p><b>Total: ${duration(total)}</b></p><p class="muted">Registre o tempo na demanda correspondente.</p>
      ${hasUndatedTime() ? '<p class="note">Tempos anteriores sem data não estão incluídos neste total.</p>' : ""}
      <div class="scroll"><table><thead><tr><th>Data</th><th>Demanda</th><th>Descrição</th><th>Tempo</th></tr></thead><tbody>${entries.map((entry) => {
        const demand = state.demands.find((item) => item.id === entry.demanda_id);
        return `<tr><td>${esc(showDate(entry.data))}</td><td><button type="button" onclick="LMCAssessoria.openDemand(${entry.demanda_id})">${demand ? value(demand, "titulo") : `Demanda #${entry.demanda_id}`}</button></td><td>${value(entry, "descricao")}</td><td>${duration(entry.minutos)}</td></tr>`;
      }).join("") || '<tr><td colspan="4">Nenhum tempo registrado neste mês.</td></tr>'}</tbody></table></div>`;
  }

  function reports() {
    if (!reportMonth) reportMonth = iso(new Date()).slice(0, 7);
    const inMonth = (date) => {
      if (!date) return false;
      const parsed = new Date(date);
      return !Number.isNaN(parsed.getTime()) && iso(parsed).startsWith(`${reportMonth}-`);
    };
    const received = state.demands.filter((demand) => inMonth(demand.recebido_em));
    const completed = state.demands.filter((demand) => demand.status === "Concluída" && inMonth(demand.concluido_em));
    const minutes = timesForMonth(reportMonth).reduce((sum, entry) => sum + entry.minutos, 0);
    const followups = state.followups.filter((entry) => entry.proximo_em.startsWith(`${reportMonth}-`));
    const rows = (items) => items.map((item) =>
      `<tr><td>#${item.id}</td><td><button type="button" onclick="LMCAssessoria.openDemand(${item.id})">${value(item, "titulo")}</button></td><td>${esc(statusLabel(item.status))}${isLate(item) ? " · Atrasada" : ""}</td><td>${esc(showDate(item.recebido_em))}</td><td>${esc(showDate(item.concluido_em))}</td></tr>`).join("")
      || '<tr><td colspan="5">Nenhuma demanda neste período.</td></tr>';
    return `<h3>Relatórios</h3><label for="ass-report-month">Mês</label><input id="ass-report-month" type="month" value="${esc(reportMonth)}" onchange="LMCAssessoria.reportMonth(this.value)">
      <p class="muted">Os totais usam as datas de recebimento, conclusão, próximo follow-up e trabalho, respectivamente. As situações e atrasos refletem o estado atual, não um histórico do mês.</p>
      <div class="grid">${can("demandas") ? `<div class="panel"><b>Recebidas no mês</b><div class="metric">${received.length}</div></div>
      <div class="panel"><b>Concluídas no mês</b><div class="metric">${completed.length}</div></div>` : ""}
      ${can("followups") ? `<div class="panel"><b>Follow-ups com data no mês</b><div class="metric">${followups.length}</div></div>` : ""}
      ${can("tempos") ? `<div class="panel"><b>Horas trabalhadas no mês</b><div class="metric">${duration(minutes)}</div></div>` : ""}</div>
      ${can("tempos") && hasUndatedTime() ? '<p class="note">Tempos anteriores sem data não estão incluídos nas horas mensais.</p>' : ""}
      ${can("demandas") ? `<h3>Demandas recebidas no mês</h3><div class="scroll"><table><thead><tr><th>Nº</th><th>Demanda</th><th>Situação atual</th><th>Recebida em</th><th>Concluída em</th></tr></thead><tbody>${rows(received)}</tbody></table></div>
      <h3>Demandas concluídas no mês</h3><div class="scroll"><table><thead><tr><th>Nº</th><th>Demanda</th><th>Situação atual</th><th>Recebida em</th><th>Concluída em</th></tr></thead><tbody>${rows(completed)}</tbody></table></div>` : '<p class="muted">Dados de demandas indisponíveis: a Central de Demandas está desativada.</p>'}`;
  }

  function trips() {
    const shown = state.trips.filter((trip) => !tripFilter || trip.status === tripFilter);
    return `<div class="row between"><h3>Viagens</h3><button type="button" class="primary" onclick="LMCAssessoria.editTrip()">+ Viagem</button></div>
      <label for="ass-trip-filter">Situação</label><select id="ass-trip-filter" onchange="LMCAssessoria.tripFilter(this.value)"><option value="">Todas</option>${options(tripStatuses, tripFilter)}</select>
      <div class="scroll"><table><thead><tr><th>Viagem</th><th>Destino</th><th>Período</th><th>Situação</th><th></th></tr></thead><tbody>${shown.map((trip) =>
        `<tr><td>${value(trip, "titulo")}</td><td>${value(trip, "destino")}</td><td>${esc(showDate(trip.data_inicio))} – ${esc(showDate(trip.data_fim))}</td><td>${value(trip, "status")}</td><td><button type="button" onclick="LMCAssessoria.editTrip('${trip.id}')">Editar</button> <button type="button" class="danger" onclick="LMCAssessoria.deleteCatalog('trips','${trip.id}')">Excluir</button></td></tr>`).join("") || '<tr><td colspan="5">Nenhuma viagem encontrada.</td></tr>'}</tbody></table></div>`;
  }

  function contacts() {
    return `<div class="row between"><h3>Contatos</h3><button type="button" class="primary" onclick="LMCAssessoria.editContact()">+ Contato</button></div>
      <div class="scroll"><table><thead><tr><th>Nome</th><th>Empresa</th><th>Cargo</th><th>Telefone</th><th>E-mail</th><th></th></tr></thead><tbody>${state.contacts.map((contact) =>
        `<tr><td>${value(contact, "nome")}</td><td>${value(contact, "empresa")}</td><td>${value(contact, "cargo")}</td><td>${value(contact, "telefone")}</td><td>${value(contact, "email")}</td><td><button type="button" onclick="LMCAssessoria.editContact('${contact.id}')">Editar</button> <button type="button" class="danger" onclick="LMCAssessoria.deleteCatalog('contacts','${contact.id}')">Excluir</button></td></tr>`).join("") || '<tr><td colspan="6">Nenhum contato cadastrado.</td></tr>'}</tbody></table></div>`;
  }

  function routines() {
    return `<div class="row between"><h3>Rotinas administrativas</h3><button type="button" class="primary" onclick="LMCAssessoria.editRoutine()">+ Rotina</button></div>
      <p class="muted">A frequência e a próxima execução são referências preenchidas manualmente; não geram atividades nem lembretes automáticos.</p>
      <div class="scroll"><table><thead><tr><th>Rotina</th><th>Frequência</th><th>Próxima execução</th><th>Situação</th><th></th></tr></thead><tbody>${state.routines.map((routine) =>
        `<tr><td>${value(routine, "titulo")}</td><td>${value(routine, "frequencia")}</td><td>${esc(showDate(routine.proxima_em))}</td><td>${value(routine, "status")}</td><td><button type="button" onclick="LMCAssessoria.editRoutine('${routine.id}')">Editar</button> <button type="button" class="danger" onclick="LMCAssessoria.deleteCatalog('routines','${routine.id}')">Excluir</button></td></tr>`).join("") || '<tr><td colspan="5">Nenhuma rotina cadastrada.</td></tr>'}</tbody></table></div>`;
  }

  function manual() {
    return `<div class="row between"><h3>Manual do contratante</h3><button type="button" class="primary" onclick="LMCAssessoria.editManualSection()">+ Seção</button></div>
      <p class="muted">Registre orientações e informações em texto, organizadas por seção. Não armazene senhas.</p>
      ${state.manualSections.map((item) => `<article class="panel"><div class="row between"><h3>${value(item, "titulo")}</h3>
        <div><button type="button" onclick="LMCAssessoria.editManualSection('${item.id}')">Editar</button> <button type="button" class="danger" onclick="LMCAssessoria.deleteCatalog('manualSections','${item.id}')">Excluir</button></div></div>
        <p class="text">${value(item, "conteudo")}</p></article>`).join("") || "<p>Nenhuma seção cadastrada.</p>"}`;
  }

  function documents() {
    const form = `<form id="ass-document-form" onsubmit="LMCAssessoria.uploadDocument(event)">
      <label for="ass-document-file">Arquivo</label><input id="ass-document-file" name="arquivo" type="file" required>
      <button type="submit" class="primary">Enviar documento</button></form>
      <p class="muted">Arquivos privados de até 10 MB: PDF, imagens JPEG/PNG/WebP, texto, CSV, Word e Excel.</p>`;
    if (state.documentsError) return `<h3>Documentos</h3>${form}<p role="alert">${esc(state.documentsError)}</p><button type="button" onclick="LMCAssessoria.refreshDocuments()">Tentar novamente</button>`;
    if (!state.documents) return `<h3>Documentos</h3>${form}<p role="status">Carregando documentos…</p>`;
    return `<h3>Documentos</h3>${form}${state.documents.map((file, index) =>
      `<div class="panel row between"><span>${esc(file.name)}</span><div><button type="button" onclick="LMCAssessoria.downloadDocument(${index})">Baixar</button> <button type="button" class="danger" onclick="LMCAssessoria.deleteDocument(${index})">Excluir</button></div></div>`).join("") || "<p>Nenhum documento cadastrado.</p>"}`;
  }

  function calendarActivities(days) {
    return [
      ...state.demands.filter((d) => d.execucao_em && !["Cancelada", "Concluída"].includes(d.status) &&
        !state.series.some((s) => s.demanda_id === d.id))
        .map((d) => ({ day: d.execucao_em, start: d.inicio?.slice(0, 5), end: d.termino?.slice(0, 5),
          label: d.titulo, demandId: d.id, kind: "Demanda", status: statusLabel(d.status),
          rawStatus: d.status, category: d.categoria, id: d.id, version: d.versao })),
      ...state.followups.filter((f) => can("followups") && !["Cancelado", "Concluído"].includes(f.status)).map((f) =>
        ({ day: f.proximo_em, start: f.horario?.slice(0, 5), label: f.assunto || "Follow-up",
          demandId: f.demanda_id, kind: "Follow-up", status: f.status, rawStatus: f.status,
          category: state.demands.find((d) => d.id === f.demanda_id)?.categoria || "", id: f.id, version: f.versao })),
      ...expandRecurrences(state.series, state.occurrences, state.demands, days),
    ];
  }

  function calendarConflict(entry, entries = calendarActivities([entry.day])) {
    if (!entry.day || !entry.start) return false;
    const start = mins(entry.start);
    const end = entry.end ? mins(entry.end) : null;
    return entries.some((other) => {
      if (other.day !== entry.day || !other.start ||
        (entry.id != null && entry.kind === other.kind && entry.id === other.id)) return false;
      const otherStart = mins(other.start);
      const otherEnd = other.end ? mins(other.end) : null;
      if (end !== null && otherEnd !== null) return start < otherEnd && otherStart < end;
      if (end !== null) return start <= otherStart && otherStart < end;
      if (otherEnd !== null) return otherStart <= start && start < otherEnd;
      return start === otherStart;
    });
  }

  function calendar() {
    if (!calendarDay) calendarDay = iso(new Date());
    const selected = new Date(`${calendarDay}T12:00:00`);
    const shiftDate = (date, amount) => {
      const result = new Date(`${date}T12:00:00`);
      result.setDate(result.getDate() + amount);
      return iso(result);
    };
    let days;
    if (calendarMode === "Dia") days = [calendarDay];
    else if (calendarMode === "Semana") {
      const first = shiftDate(calendarDay, -((selected.getDay() + 6) % 7));
      days = Array.from({ length: 7 }, (_, index) => shiftDate(first, index));
    } else {
      const count = new Date(selected.getFullYear(), selected.getMonth() + 1, 0).getDate();
      days = Array.from({ length: count }, (_, index) =>
        iso(new Date(selected.getFullYear(), selected.getMonth(), index + 1, 12)));
    }
    const allEntries = calendarActivities(days).filter((entry) => days.includes(entry.day))
      .sort((a, b) => a.day.localeCompare(b.day) || (a.start || "").localeCompare(b.start || ""));
    const entries = allEntries.filter((entry) => (!calendarCategory || entry.category === calendarCategory)
      && (!calendarStatus || entry.rawStatus === calendarStatus));
    calendarEntries = entries;
    const card = (entry, style = "") => {
      const index = entries.indexOf(entry);
      const draggable = entry.start && can(entry.kind === "Follow-up" ? "followups" : "demandas");
      const meeting = entry.kind !== "Follow-up" && entry.category === "Reunião corporativa";
      const label = meeting ? `Reunião${entry.kind === "Recorrência" ? " · Recorrência" : ""}` : entry.kind;
      return `<button type="button" class="sa-event" ${draggable ? 'draggable="true"' : ""} ondragstart="LMCAssessoria.calendarDrag(event,${index})" ondragend="LMCAssessoria.calendarEnd()"
        style="--event-color:${entry.kind === "Follow-up" ? "#598997" : meeting ? "#a66e78" : esc(state.config.cor)};${style}"
        onclick="LMCAssessoria.${entry.kind === "Recorrência" ? `openOccurrence(${index})` : `openDemand(${entry.demandId})`}">${esc(entry.start || "Sem horário")} · ${esc(label)}${calendarConflict(entry, allEntries) ? " · Conflito" : ""}<strong>${esc(entry.label)}</strong><small>${esc(entry.status)}</small></button>`;
    };
    const controls = `<div class="sa-toolbar"><div class="sa-period"><button type="button" onclick="LMCAssessoria.calendarShift(-1)" aria-label="Período anterior">‹</button><b>${esc(selected.toLocaleDateString("pt-BR", { month: "long", year: "numeric" }))}</b><button type="button" onclick="LMCAssessoria.calendarShift(1)" aria-label="Próximo período">›</button><button type="button" onclick="LMCAssessoria.calendarToday()">Hoje</button></div><div class="sa-views">${["Dia", "Semana", "Mês", "Lista"].map((mode) =>
      `<button type="button" aria-pressed="${calendarMode === mode}" onclick="LMCAssessoria.calendarMode('${mode}')">${mode}</button>`).join("")}</div></div>
      <div class="sa-filter"><label for="ass-cal-category">Categoria</label><select id="ass-cal-category" onchange="LMCAssessoria.calendarFilter('category',this.value)"><option value="">Todas</option>${options(state.categories.map((category) => category.nome), calendarCategory)}</select>
      <label for="ass-cal-status">Situação</label><select id="ass-cal-status" onchange="LMCAssessoria.calendarFilter('status',this.value)"><option value="">Todas</option>${options([...new Set([...statuses, ...followupStatuses])], calendarStatus)}</select></div>`;
    let content;
    if (calendarMode === "Lista") {
      content = entries.map((entry) => `<div class="sa-list-row"><time>${esc(showDate(entry.day))}</time>${card(entry)}</div>`).join("") || "<p>Nenhuma atividade neste período.</p>";
    } else if (calendarMode === "Mês") {
      const offset = (new Date(`${days[0]}T12:00:00`).getDay() + 6) % 7;
      content = `<div class="sa-scroll"><div class="sa-month">${["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"].map((day) => `<b>${day}</b>`).join("")}${"<div></div>".repeat(offset)}${days.map((day) => `<div class="sa-month-day"><button type="button" onclick="LMCAssessoria.calendarSelect('${day}')">${Number(day.slice(-2))}</button>${entries.filter((entry) => entry.day === day).map(card).join("")}</div>`).join("")}</div></div>`;
    } else {
      let startConfig = Number(state.config.modulos?.agendaInicio ?? 8);
      let endConfig = Number(state.config.modulos?.agendaFim ?? 19);
      if (!Number.isInteger(startConfig) || !Number.isInteger(endConfig) ||
        startConfig < 0 || endConfig > 24 || startConfig >= endConfig) {
        startConfig = 8;
        endConfig = 19;
      }
      const timed = entries.filter((entry) => entry.start);
      const startHour = Math.min(startConfig, ...timed.map((entry) => Math.floor(mins(entry.start) / 60)));
      const endHour = Math.max(endConfig, ...timed.map((entry) =>
        Math.ceil((entry.end ? mins(entry.end) : mins(entry.start) + 1) / 60)));
      const height = (endHour - startHour) * 72;
      const labels = Array.from({ length: endHour - startHour }, (_, i) =>
        `<span style="top:${i * 72}px">${time((startHour + i) * 60)}</span>`).join("");
      const columns = days.map((day) => {
        const scheduled = entries.filter((entry) => entry.day === day && entry.start);
        const lanes = [];
        const placements = scheduled.map((entry) => {
          const begin = mins(entry.start), end = entry.end ? mins(entry.end) : begin + 15;
          let lane = lanes.findIndex((finish) => finish <= begin);
          if (lane < 0) lane = lanes.length;
          lanes[lane] = end;
          return { entry, begin, end, lane };
        });
        return `<div class="sa-day-column" style="height:${height}px" ondragover="event.preventDefault()" ondrop="LMCAssessoria.calendarDrop(event,'${day}',${startHour})">${placements.map(({ entry, begin, end, lane }) =>
          card(entry, `top:${(begin - startHour * 60) * 1.2}px;height:${Math.max(20, (end - begin) * 1.2)}px;left:calc(${lane * 100 / Math.max(1, lanes.length)}% + 2px);width:calc(${100 / Math.max(1, lanes.length)}% - 4px)`)).join("")}</div>`;
      }).join("");
      content = `<div class="sa-scroll"><div class="sa-timeline ${days.length === 1 ? "sa-single" : ""}" style="--day-count:${days.length}">
        <div></div>${days.map((day) => `<div class="sa-day-heading">${esc(new Date(`${day}T12:00:00`).toLocaleDateString("pt-BR", { weekday: "short", day: "numeric" }))}${can("demandas") ? `<br><button type="button" onclick="LMCAssessoria.newForDay('${day}')">+ Demanda</button>` : ""}</div>`).join("")}
        <small>Sem horário</small>${days.map((day) => `<div>${entries.filter((entry) => entry.day === day && !entry.start).map((entry) => card(entry)).join("")}</div>`).join("")}
        <div class="sa-hours" style="height:${height}px">${labels}</div>${columns}</div></div>`;
    }
    return `<h3>Agenda operacional</h3><section class="sa-calendar">${controls}<p class="muted">${can("demandas") ? "Arraste atividades com horário para reagendar. Altere a duração na demanda ou ocorrência." : "Demandas estão disponíveis somente para consulta."} Os conflitos consideram follow-ups no horário informado. Com notificações ativadas, atividades com horário geram lembrete aproximadamente 30 minutos antes, no horário de Brasília.</p>${content}</section>`;
  }

  function renderAssessoria() {
    $("crumb").textContent = "Assessoria";
    $("nav").querySelectorAll("button").forEach((button) =>
      button.classList.toggle("active", button.id === "assessoria-nav"));
    if (!state || state.loading) {
      $("view").innerHTML = "<p role=\"status\">Carregando assessoria…</p>";
      return;
    }
    if (state.error) {
      $("view").innerHTML = `<p role="alert">${esc(state.error)}</p><button type="button" onclick="LMCAssessoria.tenantChanged()">Tentar novamente</button>`;
      return;
    }
    const configButton = superadmin() ? '<button type="button" onclick="LMCAssessoria.configure()">Modalidade e acesso</button>' : "";
    if (!enabled()) {
      $("view").innerHTML = `<h2>Assessoria executiva e pessoal</h2><p>Ative a modalidade de assessoria para este contratante.</p>${configButton}`;
      return;
    }
    const calendarName = window.LMCAuth.currentTenantName() === "Marco Anton" ? "Agenda do Marco — iCloud" : "Agenda do contratante — iCloud";
    const sectionModule = executiveModules.find(([, label]) => label === section);
    const allowedSection = section === "Visão geral" || (sectionModule && can(sectionModule[0]));
    $("view").innerHTML = `<div class="row between"><div><h2>Assessoria executiva e pessoal</h2><p class="muted">${esc(window.LMCAuth.currentTenantName())}</p></div><div class="row">${configButton}${can("icloud") ? `<a href="https://www.icloud.com/calendar/" target="_blank" rel="noopener noreferrer">${calendarName}</a>` : ""}</div></div>
      <div class="row">${["Visão geral", ...executiveModules.filter(([key]) => key !== "icloud" && can(key)).map(([, label]) => label)].map((name) =>
        `<button type="button" ${section === name ? 'class="primary"' : ""} onclick="LMCAssessoria.section('${name}')">${name}</button>`).join("")}</div>
      ${!allowedSection ? '<p role="alert">Este módulo está desativado para o contratante.</p>' : section === "Visão geral" ? dashboard() : section === "Agenda operacional" ? calendar() : section === "Central de demandas" ? demands() : section === "Follow-ups" ? followups() : section === "Viagens" ? trips() : section === "Rotinas administrativas" ? routines() : section === "Horas trabalhadas" ? workTimes() : section === "Categorias" ? categories() : section === "Contatos" ? contacts() : section === "Documentos" ? documents() : section === "Manual do contratante" ? manual() : section === "Relatórios" ? reports() : models()}`;
  }

  function categories() {
    return `<h3>Categorias</h3><form id="ass-category-form" onsubmit="LMCAssessoria.addCategory(event)">
      <label for="ass-category-name">Nova categoria</label><div class="row"><input id="ass-category-name" name="nome" required maxlength="120"><button>Adicionar</button></div></form>
      ${state.categories.map((c) => `<div class="panel row between"><span>${value(c, "nome")}</span><div><button type="button" onclick="LMCAssessoria.renameCategory('${c.id}')">Editar</button> <button type="button" class="danger" onclick="LMCAssessoria.deleteCategory('${c.id}')">Excluir</button></div></div>`).join("")}`;
  }

  function models() {
    return `<div class="row between"><h3>Modelos de checklist</h3><button type="button" onclick="LMCAssessoria.editModel()">+ Modelo</button></div>
      <p class="muted">Ao cadastrar uma demanda com uma categoria vinculada, suas etapas são copiadas para a demanda.</p>
      ${state.models.map((model) => `<div class="panel"><div class="row between"><div><b>${value(model, "nome")}</b><p>${value(model, "categoria") || "Sem categoria automática"}</p></div><div><button type="button" onclick="LMCAssessoria.editModel('${model.id}')">Editar</button> <button type="button" class="danger" onclick="LMCAssessoria.deleteModel('${model.id}')">Excluir</button></div></div><ol>${model.etapas.map((step) => `<li>${esc(step)}</li>`).join("")}</ol></div>`).join("") || "<p>Nenhum modelo cadastrado.</p>"}`;
  }

  function editModel(id) {
    if (!requireModule("checklists")) return;
    const model = id ? state.models.find((item) => item.id === id) : null;
    if (id && !model) return alert("Modelo não encontrado.");
    const data = model || { nome: "", categoria: "", etapas: [] };
    const categories = state.categories.map((category) => category.nome);
    if (data.categoria && !categories.includes(data.categoria)) categories.push(data.categoria);
    show(`<h3>${id ? "Editar" : "Novo"} modelo</h3><form id="form">${field("nome", "Nome", data)}
      ${select("categoria", "Categoria para aplicação automática", ["", ...categories], data.categoria)}
      <label for="ass-etapas">Etapas, uma por linha e na ordem desejada</label><textarea id="ass-etapas" name="etapas" rows="8">${esc(data.etapas.join("\n"))}</textarea>
      <button class="primary">Salvar</button></form>`);
    const form = $("form");
    form.onsubmit = async (event) => {
      event.preventDefault();
      const values = new FormData(form);
      const nome = values.get("nome").trim();
      const etapas = values.get("etapas").split(/\r?\n/).map((step) => step.trim()).filter(Boolean);
      if (!nome || !etapas.length || etapas.length > 200 || etapas.some((step) => step.length > 500)) {
        return alert("Informe o nome e de 1 a 200 etapas de até 500 caracteres.");
      }
      const row = { tenant_id: state.tenantId, nome, categoria: values.get("categoria"), etapas };
      try {
        form.querySelector("button").disabled = true;
        const table = db().from("assessoria_modelos");
        await execute(model ? table.update(row).eq("tenant_id", state.tenantId).eq("id", model.id).select("id").single()
          : table.insert(row).select("id").single());
        closeM();
        await refreshSaved();
      } catch (error) {
        alert(`Não foi possível salvar o modelo: ${error.message}`);
        form.querySelector("button").disabled = false;
      }
    };
  }

  async function execute(query) {
    const result = await query;
    if (result.error) throw result.error;
    return result.data;
  }

  async function reload() {
    await loadData();
    if (page === "Assessoria") render();
  }

  async function refreshSaved() {
    try {
      await reload();
      return true;
    } catch (error) {
      alert(`Alteração salva, mas não foi possível atualizar a tela: ${error.message}`);
      return false;
    }
  }

  function saveError(error) {
    return error.code === "PGRST116"
      ? "O registro foi alterado ou removido. Atualize a tela antes de tentar novamente."
      : error.message;
  }

  const catalogs = {
    trips: { table: "assessoria_viagens", label: "viagem", title: "titulo", module: "viagens" },
    contacts: { table: "assessoria_contatos", label: "contato", title: "nome", module: "contatos" },
    routines: { table: "assessoria_rotinas", label: "rotina", title: "titulo", module: "rotinas" },
    manualSections: { table: "assessoria_manual", label: "seção do manual", title: "titulo", module: "manual" },
  };

  async function saveCatalog(kind, item, row, form, tenantId, request) {
    const catalog = catalogs[kind];
    if (request !== generation || current() !== tenantId) return alert("A empresa mudou. Reabra o formulário.");
    try {
      form.querySelector("button").disabled = true;
      const table = db().from(catalog.table);
      await execute(item ? table.update(row).eq("tenant_id", tenantId).eq("id", item.id).eq("versao", item.versao).select("id").single()
        : table.insert(row).select("id").single());
      if (request !== generation || current() !== tenantId) return;
      if (document.getElementById("form") === form) closeM();
      await refreshSaved();
    } catch (error) {
      alert(`Não foi possível salvar ${catalog.label}: ${saveError(error)}`);
      form.querySelector("button").disabled = false;
    }
  }

  function editTrip(id) {
    if (!requireModule("viagens")) return;
    const item = id ? state.trips.find((trip) => trip.id === id) : null;
    if (id && !item) return alert("Viagem não encontrada. Atualize a tela.");
    const data = item || { status: "Em planejamento" };
    const tenantId = state.tenantId;
    const request = generation;
    show(`<h3>${item ? "Editar" : "Nova"} viagem</h3><form id="form">
      ${field("titulo", "Título", data)}${field("destino", "Destino", data)}
      ${field("data_inicio", "Data de início", data, "date")}${field("data_fim", "Data de término", data, "date")}
      ${select("status", "Situação", tripStatuses, data.status)}${textArea("observacoes", "Observações", data)}
      <button class="primary">Salvar</button></form>`);
    const form = $("form");
    form.onsubmit = async (event) => {
      event.preventDefault();
      const values = Object.fromEntries(new FormData(form));
      const titulo = values.titulo.trim();
      if (!titulo || Array.from(titulo).length > 300) return alert("Informe um título de até 300 caracteres.");
      if ((values.data_inicio && !validDay(values.data_inicio)) || (values.data_fim && !validDay(values.data_fim)) ||
        (values.data_inicio && values.data_fim && values.data_fim < values.data_inicio)) {
        return alert("Informe datas válidas; o término não pode anteceder o início.");
      }
      if (!tripStatuses.includes(values.status)) return alert("Informe uma situação válida.");
      await saveCatalog("trips", item, { ...values, tenant_id: tenantId, titulo,
        data_inicio: values.data_inicio || null, data_fim: values.data_fim || null }, form, tenantId, request);
    };
  }

  function editContact(id) {
    if (!requireModule("contatos")) return;
    const item = id ? state.contacts.find((contact) => contact.id === id) : null;
    if (id && !item) return alert("Contato não encontrado. Atualize a tela.");
    const data = item || {};
    const tenantId = state.tenantId;
    const request = generation;
    show(`<h3>${item ? "Editar" : "Novo"} contato</h3><form id="form">
      ${field("nome", "Nome", data)}${field("empresa", "Empresa", data)}${field("cargo", "Cargo", data)}
      ${field("telefone", "Telefone", data, "tel")}${field("email", "E-mail", data, "email")}
      ${textArea("observacoes", "Observações", data)}<button class="primary">Salvar</button></form>`);
    const form = $("form");
    form.onsubmit = async (event) => {
      event.preventDefault();
      const values = Object.fromEntries(new FormData(form));
      const nome = values.nome.trim();
      if (!nome || Array.from(nome).length > 300) return alert("Informe um nome de até 300 caracteres.");
      await saveCatalog("contacts", item, { ...values, tenant_id: tenantId, nome }, form, tenantId, request);
    };
  }

  function editRoutine(id) {
    if (!requireModule("rotinas")) return;
    const item = id ? state.routines.find((routine) => routine.id === id) : null;
    if (id && !item) return alert("Rotina não encontrada. Atualize a tela.");
    const data = item || { frequencia: "Sob demanda", status: "Ativa" };
    const tenantId = state.tenantId;
    const request = generation;
    show(`<h3>${item ? "Editar" : "Nova"} rotina</h3><form id="form">
      ${field("titulo", "Título", data)}${textArea("descricao", "Descrição", data)}
      ${select("frequencia", "Frequência", routineFrequencies, data.frequencia)}
      ${field("proxima_em", "Próxima execução", data, "date")}${select("status", "Situação", routineStatuses, data.status)}
      ${textArea("observacoes", "Observações", data)}<button class="primary">Salvar</button></form>`);
    const form = $("form");
    form.onsubmit = async (event) => {
      event.preventDefault();
      const values = Object.fromEntries(new FormData(form));
      const titulo = values.titulo.trim();
      if (!titulo || Array.from(titulo).length > 300) return alert("Informe um título de até 300 caracteres.");
      if (values.proxima_em && !validDay(values.proxima_em)) return alert("Informe uma data válida para a próxima execução.");
      if (!routineFrequencies.includes(values.frequencia) || !routineStatuses.includes(values.status)) {
        return alert("Informe frequência e situação válidas.");
      }
      await saveCatalog("routines", item, { ...values, tenant_id: tenantId, titulo, proxima_em: values.proxima_em || null },
        form, tenantId, request);
    };
  }

  function editManualSection(id) {
    if (!requireModule("manual")) return;
    const item = id ? state.manualSections.find((section) => section.id === id) : null;
    if (id && !item) return alert("Seção não encontrada. Atualize a tela.");
    const tenantId = state.tenantId;
    const request = generation;
    show(`<h3>${item ? "Editar" : "Nova"} seção do manual</h3><form id="form">
      ${field("titulo", "Título", item || {})}${textArea("conteudo", "Conteúdo", item || {})}
      <p class="muted">Não armazene senhas.</p><button class="primary">Salvar</button></form>`);
    const form = $("form");
    form.onsubmit = async (event) => {
      event.preventDefault();
      const values = Object.fromEntries(new FormData(form));
      const titulo = values.titulo.trim();
      const conteudo = values.conteudo.trim();
      if (!titulo || Array.from(titulo).length > 300) return alert("Informe um título de até 300 caracteres.");
      if (!conteudo || Array.from(conteudo).length > 20000) return alert("Informe conteúdo de até 20.000 caracteres.");
      await saveCatalog("manualSections", item, { tenant_id: tenantId, titulo, conteudo }, form, tenantId, request);
    };
  }

  function localDateTime(value) {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return `${iso(date)}T${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  }

  function encodeFilename(name) {
    const bytes = new TextEncoder().encode(name);
    if (!bytes.length || bytes.length > 180) throw new Error("O nome deve ter até 180 bytes.");
    return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function decodeFilename(encoded) {
    try {
      const base64 = encoded.replace(/-/g, "+").replace(/_/g, "/");
      const bytes = Uint8Array.from(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "=")), (char) => char.charCodeAt(0));
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes) || "Nome inválido";
    } catch {
      return "Nome inválido";
    }
  }

  async function listAttachments(tenantId, demandId) {
    const result = [];
    const prefix = `${demandId}_`;
    for (let offset = 0; ; offset += 500) {
      const { data, error } = await db().storage.from("assessoria-anexos").list(tenantId, {
        limit: 500, offset, search: prefix, sortBy: { column: "name", order: "asc" },
      });
      if (error) throw error;
      for (const file of data) {
        if (!file.name.startsWith(prefix)) continue;
        const match = file.name.match(/^[1-9][0-9]*_[0-9a-f-]{36}_([A-Za-z0-9_-]+)$/);
        if (match) result.push({ path: `${tenantId}/${file.name}`, name: decodeFilename(match[1]) });
      }
      if (data.length < 500) return result;
    }
  }

  async function refreshDocuments() {
    if (!requireModule("documentos")) return;
    const tenantId = state.tenantId;
    const request = generation;
    const view = ++documentRequest;
    state.documents = null;
    state.documentsError = "";
    if (section === "Documentos") render();
    try {
      const result = [];
      for (let offset = 0; ; offset += 500) {
        const { data, error } = await db().storage.from("assessoria-anexos").list(tenantId, {
          limit: 500, offset, search: "doc_", sortBy: { column: "name", order: "asc" },
        });
        if (error) throw error;
        if (request !== generation || view !== documentRequest || current() !== tenantId) return;
        for (const file of data) {
          const match = file.name.match(/^doc_[0-9a-f-]{36}_([A-Za-z0-9_-]+)$/);
          if (match) result.push({ path: `${tenantId}/${file.name}`, name: decodeFilename(match[1]) });
        }
        if (data.length < 500) break;
      }
      state.documents = result;
    } catch (error) {
      if (request !== generation || view !== documentRequest || current() !== tenantId) return;
      state.documentsError = `Não foi possível carregar os documentos: ${error.message}`;
    }
    if (section === "Documentos") render();
  }

  async function recordAttachment(tenantId, demandId, action, name) {
    await execute(db().from("assessoria_historico").insert({
      tenant_id: tenantId, demanda_id: demandId, tipo: "Anexo", descricao: `${action}: ${name}`,
    }));
  }

  function editDemand(id, day) {
    if (!requireModule("demandas")) return;
    const item = id ? state.demands.find((entry) => entry.id === id) : null;
    if (id && !item) return alert("Demanda não encontrada. Atualize a tela.");
    const data = item ? { ...item, recebido_em: localDateTime(item.recebido_em), prazo: localDateTime(item.prazo),
      concluido_em: localDateTime(item.concluido_em) }
      : { recebido_em: localDateTime(new Date().toISOString()), prioridade: "Normal", status: "Recebida", data_tempo: iso(new Date()) };
    if (!item && day) data.execucao_em = day;
    const categoryNames = state.categories.map((c) => c.nome);
    if (data.categoria && !categoryNames.includes(data.categoria)) categoryNames.push(data.categoria);
    show(`<h3>${id ? `Editar demanda #${id}` : "Nova demanda"}</h3><form id="form">
      ${field("titulo", "Título", data)}${field("recebido_em", "Recebida em", data, "datetime-local")}
      ${field("solicitante", "Solicitante", data)}${field("area", "Empresa ou área", data)}
      ${field("canal", "Canal de recebimento", data)}${select("categoria", "Categoria", ["", ...categoryNames], data.categoria || "")}
      ${textArea("descricao", "Descrição", data)}${select("prioridade", "Prioridade", ["Baixa", "Normal", "Alta", "Urgente"], data.prioridade)}
      ${field("prazo", "Prazo final", data, "datetime-local")}${field("execucao_em", "Data prevista de execução", data, "date")}
      ${field("inicio", "Início", data, "time")}${field("termino", "Término", data, "time")}
      ${select("status", "Situação", statuses, data.status)}${field("concluido_em", "Conclusão (opcional; automática se vazia)", data, "datetime-local")}${field("proxima_acao", "Próxima ação", data)}
      ${textArea("observacoes", "Observações", data)}${item?.minutos > 0 ? field("minutos", "Tempo anterior sem data (minutos; não incluído no mês)", data, "number") : ""}
      ${item || !can("tempos") ? "" : `${field("tempo_inicial", "Tempo dedicado inicial (minutos, opcional)", data, "number")}${field("data_tempo", "Data do tempo inicial", data, "date")}`}
      <button class="primary">Salvar</button></form>`);
    const form = $("form");
    const statusInput = $("ass-status");
    const conclusionInput = $("ass-concluido_em");
    const syncConclusion = () => { conclusionInput.disabled = statusInput.value !== "Concluída"; };
    statusInput.addEventListener("change", syncConclusion);
    syncConclusion();
    form.onsubmit = async (event) => {
      event.preventDefault();
      const { tempo_inicial, data_tempo, ...f } = Object.fromEntries(new FormData(form));
      if (!f.titulo.trim() || !f.recebido_em) return alert("Informe o título e a data de recebimento.");
      if (f.minutos !== undefined && (!/^\d+$/.test(f.minutos) || Number(f.minutos) > 2147483647)) return alert("Informe o tempo anterior em minutos, sem valores negativos.");
      if (tempo_inicial) {
        if (!/^[0-9]+$/.test(tempo_inicial) || Number(tempo_inicial) <= 0 || Number(tempo_inicial) > 2147483647 ||
          !validDay(data_tempo)) {
          return alert("Informe uma data válida e o tempo inicial em minutos inteiros maiores que zero.");
        }
      }
      if ((f.inicio || f.termino) && (!f.execucao_em || !f.inicio || !f.termino || f.inicio >= f.termino)) {
        return alert("Informe data e horários válidos de início e término.");
      }
      if (f.status === "Concluída" && f.concluido_em &&
        (Number.isNaN(new Date(f.concluido_em).getTime()) || localDateTime(new Date(f.concluido_em).toISOString()) !== f.concluido_em)) {
        return alert("Informe uma data e horário de conclusão válidos.");
      }
      if (!state.series.some((s) => s.demanda_id === id) && !["Cancelada", "Concluída"].includes(f.status) &&
        calendarConflict({ id, kind: "Demanda", day: f.execucao_em, start: f.inicio, end: f.termino }) &&
        !confirm("Há conflito de horário com outra atividade ou follow-up. Deseja continuar?")) return;
      const row = { ...f, titulo: f.titulo.trim(), tenant_id: state.tenantId,
        recebido_em: new Date(f.recebido_em).toISOString(), prazo: f.prazo ? new Date(f.prazo).toISOString() : null,
        execucao_em: f.execucao_em || null, inicio: f.inicio || null, termino: f.termino || null,
        ...(f.minutos === undefined ? {} : { minutos: Number(f.minutos) }),
        concluido_em: f.status === "Concluída"
          ? (!f.concluido_em || f.concluido_em === localDateTime(item?.concluido_em)
            ? item?.concluido_em || new Date().toISOString() : new Date(f.concluido_em).toISOString())
          : null };
      try {
        form.querySelector("button").disabled = true;
        const table = db().from("assessoria_demandas");
        await execute(id ? table.update(row).eq("tenant_id", state.tenantId).eq("id", id).eq("versao", item.versao).select("id").single()
          : tempo_inicial ? db().rpc("criar_demanda_assessoria_com_tempo", { p_dados: row, p_data: data_tempo, p_minutos: Number(tempo_inicial) })
          : table.insert(row).select("id").single());
        closeM();
        await refreshSaved();
      } catch (error) {
        alert(`Não foi possível salvar a demanda: ${saveError(error)}`);
        form.querySelector("button").disabled = false;
      }
    };
  }

  function editSeries(demandId) {
    if (!requireModule("agenda") || !requireModule("demandas")) return;
    const demand = state.demands.find((item) => item.id === demandId);
    if (!demand) return alert("Demanda não encontrada. Atualize a tela.");
    const series = state.series.find((item) => item.demanda_id === demandId);
    const data = series || { frequencia: "Semanal", inicio_em: demand.execucao_em || iso(new Date()),
      fim_em: "", inicio: demand.inicio?.slice(0, 5) || "", termino: demand.termino?.slice(0, 5) || "" };
    const changes = series ? state.occurrences.filter((o) => o.serie_id === series.id)
      .sort((a, b) => a.original_em.localeCompare(b.original_em)) : [];
    show(`<h3>${series ? "Editar" : "Criar"} série recorrente · demanda #${demandId}</h3>
      <form id="form">${select("frequencia", "Repetição", ["Diária", "Semanal", "Mensal"], data.frequencia)}
      ${field("inicio_em", "Primeira data", data, "date")}${field("fim_em", "Última data (opcional)", data, "date")}
      ${field("inicio", "Início (opcional)", data, "time")}${field("termino", "Término (opcional)", data, "time")}
      <p class="muted">A repetição mensal ocorre no mesmo dia do mês; meses sem esse dia são ignorados. Alterações individuais são mantidas e só se aplicam se sua data original pertencer à série.</p>
      <button class="primary">Salvar série</button></form>
      ${series ? `<button type="button" class="danger" onclick="LMCAssessoria.deleteSeries('${series.id}')">Excluir série</button>
      <h3>Alterações individuais</h3>${changes.map((o) => `<div class="panel">${esc(showDate(o.original_em))} → ${o.cancelada ? "Cancelada" : esc(showDate(o.data))} <button type="button" onclick="LMCAssessoria.editOccurrence('${series.id}','${o.original_em}')">Editar</button> <button type="button" onclick="LMCAssessoria.restoreOccurrence('${o.id}')">Restaurar padrão</button></div>`).join("") || "<p>Nenhuma alteração individual.</p>"}` : ""}`);
    const form = $("form");
    const tenantId = state.tenantId;
    const request = generation;
    form.onsubmit = async (event) => {
      event.preventDefault();
      const f = Object.fromEntries(new FormData(form));
      if (!["Diária", "Semanal", "Mensal"].includes(f.frequencia) || !validDay(f.inicio_em) ||
        (f.fim_em && (!validDay(f.fim_em) || f.fim_em < f.inicio_em))) return alert("Informe frequência e datas válidas para a série.");
      if ((f.inicio || f.termino) && (!f.inicio || !f.termino || f.inicio >= f.termino)) {
        return alert("Informe horários válidos de início e término, ou deixe ambos vazios.");
      }
      const row = { tenant_id: tenantId, demanda_id: demandId, frequencia: f.frequencia,
        inicio_em: f.inicio_em, fim_em: f.fim_em || null, inicio: f.inicio || null, termino: f.termino || null };
      try {
        form.querySelector("button").disabled = true;
        const table = db().from("assessoria_series");
        await execute(series ? table.update(row).eq("tenant_id", tenantId).eq("id", series.id).eq("versao", series.versao).select("id").single()
          : table.insert(row).select("id").single());
        if (request !== generation || current() !== tenantId) return;
        closeM();
        if (await refreshSaved()) await openDemand(demandId);
      } catch (error) {
        alert(`Não foi possível salvar a série: ${saveError(error)}`);
        form.querySelector("button").disabled = false;
      }
    };
  }

  async function saveOccurrence(series, original, values) {
    const previous = state.occurrences.find((o) => o.serie_id === series.id && o.original_em === original);
    const row = { tenant_id: state.tenantId, serie_id: series.id, original_em: original, ...values };
    const table = db().from("assessoria_ocorrencias");
    await execute(previous ? table.update(row).eq("tenant_id", state.tenantId).eq("id", previous.id).eq("versao", previous.versao).select("id").single()
      : table.insert(row).select("id").single());
  }

  function editOccurrence(seriesId, original) {
    if (!requireModule("agenda") || !requireModule("demandas")) return;
    const series = state.series.find((item) => item.id === seriesId);
    if (!series || !recurrenceMatches(series, original)) return alert("Esta data não pertence à série atual. Restaure o padrão na configuração da série.");
    const previous = state.occurrences.find((item) => item.serie_id === seriesId && item.original_em === original);
    const data = previous || { data: original, inicio: series.inicio?.slice(0, 5) || "", termino: series.termino?.slice(0, 5) || "", cancelada: false };
    show(`<h3>Editar ocorrência de ${esc(showDate(original))}</h3><form id="form">
      ${field("data", "Data", data, "date")}${field("inicio", "Início", data, "time")}${field("termino", "Término", data, "time")}
      ${select("situacao", "Situação", ["Ativa", "Cancelada"], data.cancelada ? "Cancelada" : "Ativa")}<button class="primary">Salvar ocorrência</button></form>`);
    const form = $("form");
    const tenantId = state.tenantId;
    const request = generation;
    form.onsubmit = async (event) => {
      event.preventDefault();
      const f = Object.fromEntries(new FormData(form));
      if (!validDay(f.data)) return alert("Informe uma data válida.");
      if (!["Ativa", "Cancelada"].includes(f.situacao)) return alert("Informe uma situação válida.");
      if ((f.inicio || f.termino) && (!f.inicio || !f.termino || f.inicio >= f.termino)) {
        return alert("Informe horários válidos de início e término, ou deixe ambos vazios.");
      }
      const values = { data: f.data, inicio: f.inicio || null, termino: f.termino || null, cancelada: f.situacao === "Cancelada" };
      if (!values.cancelada && calendarConflict({ id: `${seriesId}:${original}`, kind: "Recorrência",
        day: values.data, start: values.inicio, end: values.termino }) &&
        !confirm("Há conflito de horário com outra atividade ou follow-up. Deseja continuar?")) return;
      try {
        form.querySelector("button").disabled = true;
        await saveOccurrence(series, original, values);
        if (request !== generation || current() !== tenantId) return;
        closeM();
        await refreshSaved();
      } catch (error) {
        alert(`Não foi possível salvar a ocorrência: ${saveError(error)}`);
        form.querySelector("button").disabled = false;
      }
    };
  }

  async function openDemand(id) {
    const item = state.demands.find((entry) => entry.id === id);
    if (!item) return alert("Demanda não encontrada. Atualize a tela.");
    const request = generation;
    const view = ++demandView;
    const tenantId = state.tenantId;
    try {
      const [history, attachmentResult] = await Promise.all([
        fetchRows("assessoria_historico", "criado_em", tenantId, request, false, id),
        listAttachments(tenantId, id).then((data) => ({ data, error: null }), (error) => ({ data: [], error })),
      ]);
      if (request !== generation || view !== demandView || tenantId !== current()) return;
      attachments = attachmentResult.data;
      attachmentDemand = id;
      const list = state.followups.filter((f) => f.demanda_id === id);
      const checklist = state.checklist.filter((step) => step.demanda_id === id);
      const times = state.times.filter((entry) => entry.demanda_id === id)
        .sort((a, b) => b.data.localeCompare(a.data) || a.id.localeCompare(b.id));
      show(`<h3 id="ass-demand-details">Demanda #${id} · ${value(item, "titulo")}</h3>
        <p>${esc(statusLabel(item.status))}${isLate(item) ? " · Atrasada" : ""} · Prazo: ${esc(showDate(item.prazo))}${item.concluido_em ? ` · Conclusão: ${esc(showDate(item.concluido_em))}` : ""}</p>
        <p><b>Recebida em:</b> ${esc(showDate(item.recebido_em))} · <b>Solicitante:</b> ${value(item, "solicitante")} · <b>Área:</b> ${value(item, "area")} · <b>Canal:</b> ${value(item, "canal")}</p>
        <p><b>Categoria:</b> ${value(item, "categoria")} · <b>Prioridade:</b> ${value(item, "prioridade")} · <b>Execução:</b> ${esc(showDate(item.execucao_em))} ${value(item, "inicio")} – ${value(item, "termino")}</p>
        <p><b>Descrição:</b> ${value(item, "descricao")}</p><p><b>Próxima ação:</b> ${value(item, "proxima_acao")}</p><p><b>Observações:</b> ${value(item, "observacoes")}</p>
        ${can("demandas") ? "" : '<p class="note">Demanda disponível somente para consulta.</p>'}
        <div class="row">${can("demandas") ? `<button type="button" onclick="LMCAssessoria.editDemand(${id})">Editar demanda</button>${can("agenda") ? `<button type="button" onclick="LMCAssessoria.editSeries(${id})">${state.series.some((s) => s.demanda_id === id) ? "Editar série recorrente" : "Criar série recorrente"}</button>` : ""}` : ""}${can("followups") ? `<button type="button" onclick="LMCAssessoria.editFollowup(${id})">+ Follow-up</button>` : ""}</div>
        ${can("tempos") ? `<h3>Tempo dedicado</h3><p>Total registrado com data: ${duration(times.reduce((sum, entry) => sum + entry.minutos, 0))}</p>
        ${item.minutos > 0 ? `<p class="note">Tempo anterior sem data: ${duration(item.minutos)}. Não incluído nas horas mensais.</p>` : ""}
        ${times.map((entry) => `<div class="panel"><b>${esc(showDate(entry.data))} · ${duration(entry.minutos)}</b><p>${value(entry, "descricao")}</p>
          <button type="button" onclick="LMCAssessoria.editTime(${id},'${entry.id}')">Editar</button>
          <button type="button" class="danger" onclick="LMCAssessoria.deleteTime(${id},'${entry.id}')">Excluir</button></div>`).join("") || "<p>Nenhum tempo registrado com data.</p>"}
        <button type="button" onclick="LMCAssessoria.editTime(${id})">+ Registrar tempo</button>` : ""}
        ${can("checklists") ? `<h3>Checklist</h3>${checklist.map((step, index) => `<div class="row panel">
          <label><input type="checkbox" style="width:auto" ${step.concluido ? "checked" : ""} onchange="LMCAssessoria.toggleStep(${id},'${step.id}',this.checked)"> ${value(step, "descricao")}</label>
          <button type="button" onclick="LMCAssessoria.editStep(${id},'${step.id}')">Editar</button>
          <button type="button" ${index === 0 ? "disabled" : ""} onclick="LMCAssessoria.moveStep(${id},'${step.id}',-1)">↑</button>
          <button type="button" ${index === checklist.length - 1 ? "disabled" : ""} onclick="LMCAssessoria.moveStep(${id},'${step.id}',1)">↓</button>
          <button type="button" class="danger" onclick="LMCAssessoria.deleteStep(${id},'${step.id}')">Excluir</button></div>`).join("") || "<p>Nenhuma etapa.</p>"}
        <button type="button" onclick="LMCAssessoria.addStep(${id})">+ Etapa</button>` : ""}
        ${can("followups") ? `<h3>Follow-ups</h3>${list.map((f) => `<div class="panel"><b>${value(f, "assunto")}</b> · ${esc(showDate(f.proximo_em))} · ${value(f, "responsavel")} · ${value(f, "status")} <button type="button" onclick="LMCAssessoria.editFollowup(${id},'${f.id}')">Editar</button></div>`).join("") || "<p>Nenhum acompanhamento.</p>"}` : ""}
        <h3>Anexos</h3>${attachmentResult.error ? `<p role="alert">Não foi possível carregar os anexos: ${esc(attachmentResult.error.message)}</p><button type="button" onclick="LMCAssessoria.openDemand(${id})">Tentar novamente</button>` :
          `${can("demandas") ? `<form id="ass-attachment-form" onsubmit="LMCAssessoria.uploadAttachment(event,${id})"><label for="ass-attachment-file">Arquivo (até 10 MB)</label><input id="ass-attachment-file" name="arquivo" type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,.txt,.csv,.doc,.docx,.xls,.xlsx" required><button>Adicionar anexo</button></form>` : ""}
          ${attachments.map((file, index) => `<div class="panel row"><span>${esc(file.name)}</span><button type="button" onclick="LMCAssessoria.downloadAttachment(${id},${index})">Baixar</button>${can("demandas") ? `<button type="button" class="danger" onclick="LMCAssessoria.deleteAttachment(${id},${index})">Excluir</button>` : ""}</div>`).join("") || "<p>Nenhum anexo.</p>"}`}
        <h3>Histórico</h3>${can("demandas") ? '<form id="ass-history-form"><label for="ass-history-text">Novo registro</label><textarea id="ass-history-text" name="descricao" required></textarea><button>Registrar</button></form>' : ""}
        ${history.map((h) => `<div class="panel"><b>${esc(showDate(h.criado_em))} · ${value(h, "tipo")}</b><p>${value(h, "descricao")}</p>${Object.keys(h.detalhes || {}).length ? `<details><summary>Detalhes da alteração</summary><pre style="white-space:pre-wrap">${esc(JSON.stringify(h.detalhes, null, 2))}</pre></details>` : ""}</div>`).join("")}`);
      const historyForm = document.getElementById("ass-history-form");
      if (historyForm) historyForm.onsubmit = async (event) => {
        event.preventDefault();
        const form = event.target;
        const descricao = new FormData(form).get("descricao").trim();
        if (!descricao) return alert("Descreva o acontecimento.");
        try {
          await execute(db().from("assessoria_historico").insert({ tenant_id: state.tenantId, demanda_id: id, descricao }));
          closeM();
          await openDemand(id);
        } catch (error) { alert(`Não foi possível registrar o histórico: ${error.message}`); }
      };
    } catch (error) { alert(`Não foi possível abrir a demanda: ${error.message}`); }
  }

  function editTime(demandId, timeId) {
    if (!requireModule("tempos")) return;
    if (!state.demands.some((entry) => entry.id === demandId)) return alert("Demanda não encontrada. Atualize a tela.");
    const item = timeId ? state.times.find((entry) => entry.id === timeId && entry.demanda_id === demandId) : null;
    if (timeId && !item) return alert("Registro de tempo não encontrado. Atualize a tela.");
    const data = item || { data: iso(new Date()), minutos: "", descricao: "" };
    const tenantId = state.tenantId;
    const request = generation;
    show(`<h3>${item ? "Editar" : "Registrar"} tempo · demanda #${demandId}</h3><form id="form">
      ${field("data", "Data do trabalho", data, "date")}${field("minutos", "Tempo trabalhado (minutos)", data, "number")}
      ${textArea("descricao", "Descrição", data)}<button class="primary">Salvar</button></form>`);
    const form = $("form");
    form.onsubmit = async (event) => {
      event.preventDefault();
      const values = Object.fromEntries(new FormData(form));
      if (!validDay(values.data)) return alert("Informe uma data válida para o trabalho.");
      if (!/^[0-9]+$/.test(values.minutos) || Number(values.minutos) <= 0 || Number(values.minutos) > 2147483647) {
        return alert("Informe o tempo trabalhado em minutos inteiros maiores que zero.");
      }
      const row = { tenant_id: tenantId, demanda_id: demandId, data: values.data,
        minutos: Number(values.minutos), descricao: values.descricao };
      try {
        form.querySelector("button").disabled = true;
        const table = db().from("assessoria_tempos");
        await execute(item ? table.update(row).eq("tenant_id", tenantId).eq("id", item.id).eq("versao", item.versao).select("id").single()
          : table.insert(row).select("id").single());
        if (request !== generation || current() !== tenantId) return;
        const reopen = document.getElementById("form") === form;
        if (reopen) closeM();
        if (await refreshSaved() && reopen && request === generation && current() === tenantId) await openDemand(demandId);
      } catch (error) {
        alert(`Não foi possível salvar o tempo: ${saveError(error)}`);
        form.querySelector("button").disabled = false;
      }
    };
  }

  function editFollowup(demandId, followupId) {
    if (!requireModule("followups")) return;
    const item = followupId ? state.followups.find((entry) => entry.id === followupId && entry.demanda_id === demandId) : null;
    if (followupId && !item) return alert("Follow-up não encontrado.");
    const data = item || { status: "Pendente", proximo_em: iso(new Date()) };
    show(`<h3>${item ? "Editar" : "Novo"} follow-up · demanda #${demandId}</h3><form id="form">
      ${field("responsavel", "Responsável pelo retorno", data)}${field("canal", "Canal", data)}${field("assunto", "Assunto", data)}
      ${field("ultimo_contato", "Último contato", data, "date")}${field("proxima_acao", "Próxima ação", data)}
      ${field("proximo_em", "Próximo follow-up", data, "date")}${field("horario", "Horário", data, "time")}
      ${textArea("resposta", "Resposta recebida", data)}${textArea("observacoes", "Observações", data)}
      ${select("status", "Situação", followupStatuses, data.status)}<button class="primary">Salvar</button></form>`);
    const form = $("form");
    form.onsubmit = async (event) => {
      event.preventDefault();
      const f = Object.fromEntries(new FormData(form));
      if (!f.proximo_em) return alert("Informe a data do próximo follow-up.");
      if (!["Cancelado", "Concluído"].includes(f.status) &&
        calendarConflict({ id: followupId, kind: "Follow-up", day: f.proximo_em, start: f.horario }) &&
        !confirm("Há conflito de horário com outra atividade ou follow-up. Deseja continuar?")) return;
      const row = { ...f, tenant_id: state.tenantId, demanda_id: demandId,
        ultimo_contato: f.ultimo_contato || null, horario: f.horario || null };
      try {
        form.querySelector("button").disabled = true;
        const table = db().from("assessoria_followups");
        await execute(item ? table.update(row).eq("tenant_id", state.tenantId).eq("id", item.id).eq("versao", item.versao).select("id").single()
          : table.insert(row).select("id").single());
        closeM();
        if (await refreshSaved()) await openDemand(demandId);
      } catch (error) {
        alert(`Não foi possível salvar o follow-up: ${saveError(error)}`);
        form.querySelector("button").disabled = false;
      }
    };
  }

  async function configure() {
    if (!superadmin() || !state) return;
    try {
      const tenantId = state.tenantId;
      const request = generation;
      const [management, grants] = await Promise.all([
        window.LMCAuth.listManagement(),
        execute(db().from("assessoria_acessos").select("user_id").eq("tenant_id", tenantId)),
      ]);
      if (request !== generation || tenantId !== current() || !superadmin()) return;
      const admins = management.admins.filter((admin) => admin.tenantId === tenantId);
      const granted = new Set(grants.map((grant) => grant.user_id));
      const config = state.config || { modalidade: "atendimento", cor: "#79658f" };
      const startHour = config.modulos?.agendaInicio ?? 8;
      const endHour = config.modulos?.agendaFim ?? 19;
      show(`<h3>Modalidade e acesso</h3><form id="form">
        <label for="ass-modalidade">Modalidade de prestação de serviços</label><select id="ass-modalidade" name="modalidade">
          ${[["atendimento", "Gestão de atendimento ao cliente"], ["assessoria", "Assessoria executiva e pessoal"], ["integrada", "Gestão integrada"]].map(([key, label]) =>
            `<option value="${key}"${config.modalidade === key ? " selected" : ""}>${label}</option>`).join("")}</select>
        <label for="ass-cor">Cor do contratante</label><input id="ass-cor" name="cor" type="color" value="${esc(config.cor)}">
        <label for="ass-agenda-inicio">Grade: hora inicial (0 a 23)</label><input id="ass-agenda-inicio" name="agendaInicio" type="number" min="0" max="23" required value="${esc(startHour)}">
        <label for="ass-agenda-fim">Grade: hora final (1 a 24)</label><input id="ass-agenda-fim" name="agendaFim" type="number" min="1" max="24" required value="${esc(endHour)}">
        <h3>Módulos da assessoria</h3>${executiveModules.map(([key, label]) => `<label><input type="checkbox" name="mod_${key}" ${flag(config, key) ? "checked" : ""} style="width:auto"> ${esc(label)}</label>`).join("")}
        <h3>Módulos de atendimento</h3><p class="muted">O controle de atendimento oculta as telas, mas não restringe o acesso aos dados compartilhados.</p>${legacyModules.map(([key, label]) => `<label><input type="checkbox" name="mod_${key}" ${flag(config, key) ? "checked" : ""} style="width:auto"> ${esc(label)}</label>`).join("")}
        <h3>Administradores autorizados</h3><p class="muted">Somente administradores marcados e a superadmin podem acessar a assessoria.</p>
        ${admins.map((admin) => `<label><input type="checkbox" name="admin" value="${esc(admin.id)}" ${granted.has(admin.id) ? "checked" : ""} style="width:auto"> ${esc(admin.email || admin.id)}${admin.active ? "" : " (desativado)"}</label>`).join("") || "<p>Nenhum administrador cadastrado.</p>"}
        <p class="muted">A alteração de modalidade não remove os dados existentes.</p><button class="primary">Salvar</button></form>`);
      const form = $("form");
      form.onsubmit = async (event) => {
        event.preventDefault();
        const values = new FormData(form);
        const selected = new Set(values.getAll("admin"));
        const agendaInicio = Number(values.get("agendaInicio"));
        const agendaFim = Number(values.get("agendaFim"));
        if (!Number.isInteger(agendaInicio) || !Number.isInteger(agendaFim) ||
          agendaInicio < 0 || agendaFim > 24 || agendaInicio >= agendaFim) {
          return alert("Informe um intervalo válido para a grade horária.");
        }
        try {
          form.querySelector("button").disabled = true;
          await execute(db().rpc("salvar_config_assessoria", { p_tenant: tenantId,
            p_modalidade: values.get("modalidade"), p_cor: values.get("cor"),
            p_modulos: { ...(config.modulos || {}), agendaInicio, agendaFim,
              ...Object.fromEntries([...executiveModules, ...legacyModules].map(([key]) => [key, values.get(`mod_${key}`) === "on"])) },
            p_conceder: [...selected].filter((id) => !granted.has(id)),
            p_revogar: admins.filter((admin) => granted.has(admin.id) && !selected.has(admin.id)).map((admin) => admin.id) }));
          closeM();
          await tenantChanged();
        } catch (error) {
          alert(`Não foi possível salvar a configuração: ${error.message}`);
          form.querySelector("button").disabled = false;
        }
      };
    } catch (error) {
      alert(`Não foi possível carregar a configuração: ${error.message}`);
    }
  }

  window.LMCAssessoria = {
    reset,
    tenantChanged,
    generalCalendar,
    expandGeneral,
    companyCalendar(days) {
      if (!can("agenda") || state.loading) return [];
      return calendarActivities(days).map((entry) => ({
        tenantId: current(), date: entry.day, start: entry.start || "", end: entry.end || "",
        client: entry.label, kind: entry.kind, status: entry.rawStatus,
        source: "assessoria", demandId: entry.demandId,
      }));
    },
    legacyAllowed,
    configure,
    editDemand,
    openDemand,
    editFollowup,
    editTime,
    editModel,
    editTrip,
    editContact,
    editRoutine,
    editManualSection,
    editSeries,
    editOccurrence,
    openOccurrence(index) {
      const entry = calendarEntries[index];
      if (!entry || entry.kind !== "Recorrência") return alert("Ocorrência não encontrada. Atualize a agenda.");
      const series = state.series.find((item) => item.id === entry.seriesId);
      if (!series) return alert("Série não encontrada. Atualize a agenda.");
      show(`<h3>${esc(entry.label)}</h3><p>${esc(showDate(entry.day))} · ${esc(entry.start || "Sem horário")}${entry.end ? ` – ${esc(entry.end)}` : ""}</p>
        <button type="button" onclick="LMCAssessoria.openDemand(${entry.demandId})">Abrir demanda</button>
        ${can("demandas") && can("agenda") ? `<button type="button" onclick="LMCAssessoria.editOccurrence('${series.id}','${entry.original}')">Editar esta ocorrência</button>
        <button type="button" onclick="LMCAssessoria.editSeries(${entry.demandId})">Editar série</button>` : ""}`);
    },
    async deleteSeries(id) {
      if (!requireModule("agenda") || !requireModule("demandas")) return;
      const series = state.series.find((item) => item.id === id);
      if (!series) return alert("Série não encontrada. Atualize a tela.");
      if (!confirm("Excluir a série e suas alterações individuais? A demanda e sua data original serão mantidas.")) return;
      const tenantId = state.tenantId;
      const request = generation;
      try {
        await execute(db().from("assessoria_series").delete().eq("tenant_id", tenantId)
          .eq("id", series.id).eq("versao", series.versao).select("id").single());
        if (request !== generation || current() !== tenantId) return;
        closeM();
        if (await refreshSaved()) await openDemand(series.demanda_id);
      } catch (error) { alert(`Não foi possível excluir a série: ${saveError(error)}`); }
    },
    async restoreOccurrence(id) {
      if (!requireModule("agenda") || !requireModule("demandas")) return;
      const item = state.occurrences.find((occurrence) => occurrence.id === id);
      const series = item && state.series.find((entry) => entry.id === item.serie_id);
      if (!item || !series) return alert("Alteração individual não encontrada. Atualize a tela.");
      if (!confirm("Restaurar o padrão da série para esta ocorrência?")) return;
      const tenantId = state.tenantId;
      const request = generation;
      try {
        await execute(db().from("assessoria_ocorrencias").delete().eq("tenant_id", tenantId)
          .eq("id", item.id).eq("versao", item.versao).select("id").single());
        if (request !== generation || current() !== tenantId) return;
        closeM();
        if (await refreshSaved()) editSeries(series.demanda_id);
      } catch (error) { alert(`Não foi possível restaurar a ocorrência: ${saveError(error)}`); }
    },
    refreshDocuments,
    async uploadDocument(event) {
      event.preventDefault();
      if (!requireModule("documentos")) return;
      const form = event.target;
      const file = form.elements.namedItem("arquivo").files[0];
      if (!file) return alert("Selecione um arquivo.");
      if (!attachmentTypes.has(file.type)) return alert("Tipo de arquivo não permitido. Use PDF, imagem, texto, CSV, Word ou Excel.");
      if (file.size > 10485760) return alert("O arquivo deve ter no máximo 10 MB.");
      let encoded;
      try { encoded = encodeFilename(file.name); } catch (error) { return alert(error.message); }
      const tenantId = state.tenantId;
      const request = generation;
      const path = `${tenantId}/doc_${window.crypto.randomUUID()}_${encoded}`;
      const button = form.querySelector("button");
      button.disabled = true;
      try {
        await execute(db().storage.from("assessoria-anexos").upload(path, file, { contentType: file.type, upsert: false }));
      } catch (error) {
        button.disabled = false;
        return alert(`Não foi possível confirmar o envio: ${error.message}. Atualize a lista antes de tentar novamente.`);
      }
      if (request === generation && current() === tenantId) await refreshDocuments();
    },
    async downloadDocument(index) {
      if (!requireModule("documentos")) return;
      const file = state.documents?.[index];
      if (!file) return alert("Documento não encontrado. Atualize a lista.");
      try {
        const { data, error } = await db().storage.from("assessoria-anexos").createSignedUrl(file.path, 60, { download: file.name });
        if (error) throw error;
        const link = document.createElement("a");
        link.href = data.signedUrl;
        link.download = file.name;
        link.rel = "noopener noreferrer";
        link.click();
      } catch (error) { alert(`Não foi possível baixar o documento: ${error.message}`); }
    },
    async deleteDocument(index) {
      if (!requireModule("documentos")) return;
      const file = state.documents?.[index];
      if (!file) return alert("Documento não encontrado. Atualize a lista.");
      if (!confirm(`Excluir o documento "${file.name}"?`)) return;
      const tenantId = state.tenantId;
      const request = generation;
      try {
        const removed = await execute(db().storage.from("assessoria-anexos").remove([file.path]));
        if (!removed?.some((entry) => entry.name === file.path)) throw new Error("A exclusão não foi confirmada.");
      } catch (error) { return alert(`Não foi possível confirmar a exclusão: ${error.message}`); }
      if (request === generation && current() === tenantId) await refreshDocuments();
    },
    async uploadAttachment(event, id) {
      event.preventDefault();
      if (!requireModule("demandas")) return;
      const form = event.target;
      const file = form.elements.namedItem("arquivo").files[0];
      if (!file) return alert("Selecione um arquivo.");
      if (!attachmentTypes.has(file.type)) return alert("Tipo de arquivo não permitido. Use PDF, imagem, texto, CSV, Word ou Excel.");
      if (file.size > 10485760) return alert("O arquivo deve ter no máximo 10 MB.");
      let encoded;
      try { encoded = encodeFilename(file.name); } catch (error) { return alert(error.message); }
      const tenantId = state.tenantId;
      const request = generation;
      const view = demandView;
      if (attachmentDemand !== id) return alert("Atualize a demanda antes de adicionar o anexo.");
      const path = `${tenantId}/${id}_${window.crypto.randomUUID()}_${encoded}`;
      const button = form.querySelector("button");
      button.disabled = true;
      try {
        await execute(db().storage.from("assessoria-anexos").upload(path, file, { contentType: file.type, upsert: false }));
      } catch (error) {
        button.disabled = false;
        return alert(`Não foi possível confirmar o envio: ${error.message}. Atualize a demanda antes de tentar novamente.`);
      }
      try {
        await recordAttachment(tenantId, id, "Anexo adicionado", file.name);
      } catch (error) {
        alert(`O anexo foi enviado, mas não foi possível registrar o histórico: ${error.message}. Registre o acontecimento manualmente.`);
      }
      if (request === generation && view === demandView && current() === tenantId &&
        document.getElementById("ass-attachment-form") === form) { closeM(); await openDemand(id); }
    },
    async downloadAttachment(id, index) {
      const file = attachmentDemand === id ? attachments[index] : null;
      if (!file) return alert("Anexo não encontrado. Atualize a demanda.");
      try {
        const { data, error } = await db().storage.from("assessoria-anexos").createSignedUrl(file.path, 60, { download: file.name });
        if (error) throw error;
        const link = document.createElement("a");
        link.href = data.signedUrl;
        link.download = file.name;
        link.rel = "noopener noreferrer";
        link.click();
      } catch (error) { alert(`Não foi possível baixar o anexo: ${error.message}`); }
    },
    async deleteAttachment(id, index) {
      if (!requireModule("demandas")) return;
      const file = attachmentDemand === id ? attachments[index] : null;
      if (!file) return alert("Anexo não encontrado. Atualize a demanda.");
      if (!confirm(`Excluir o anexo "${file.name}"?`)) return;
      const tenantId = state.tenantId;
      const request = generation;
      const view = demandView;
      const form = document.getElementById("ass-attachment-form");
      try {
        const removed = await execute(db().storage.from("assessoria-anexos").remove([file.path]));
        if (!removed?.some((entry) => entry.name === file.path)) throw new Error("A exclusão não foi confirmada.");
      } catch (error) { return alert(`Não foi possível confirmar a exclusão: ${error.message}`); }
      try {
        await recordAttachment(tenantId, id, "Anexo excluído", file.name);
      } catch (error) {
        alert(`O anexo foi excluído, mas não foi possível registrar o histórico: ${error.message}. Registre o acontecimento manualmente.`);
      }
      if (request === generation && view === demandView && current() === tenantId &&
        form && document.getElementById("ass-attachment-form") === form) { closeM(); await openDemand(id); }
    },
    async openFromGeneral(id) {
      if (!state || state.loading) await tenantChanged();
      if (!enabled()) return alert("Não foi possível abrir a assessoria desta empresa.");
      page = "Assessoria";
      section = can("demandas") ? "Central de demandas" : "Visão geral";
      render();
      await openDemand(id);
    },
    open() { page = "Assessoria"; section = "Visão geral"; render(); },
    section(name) {
      const module = executiveModules.find(([, label]) => label === name);
      if (name !== "Visão geral" && (!module || !requireModule(module[0]))) return;
      section = name; demandFilter = ""; followupFilter = ""; tripFilter = ""; render();
      if (name === "Documentos") void refreshDocuments();
    },
    tripFilter(status) {
      if (status && !tripStatuses.includes(status)) return alert("Informe uma situação válida.");
      tripFilter = status;
      render();
    },
    async deleteCatalog(kind, id) {
      if (!Object.prototype.hasOwnProperty.call(catalogs, kind)) return alert("Tipo de cadastro inválido.");
      const catalog = catalogs[kind];
      if (!requireModule(catalog.module)) return;
      const item = state[kind].find((entry) => entry.id === id);
      if (!item) return alert("Registro não encontrado. Atualize a tela.");
      if (!confirm(`Excluir ${catalog.label} "${item[catalog.title]}"?`)) return;
      const tenantId = state.tenantId;
      const request = generation;
      try {
        await execute(db().from(catalog.table).delete().eq("tenant_id", tenantId)
          .eq("id", item.id).eq("versao", item.versao).select("id").single());
        if (request === generation && current() === tenantId) await refreshSaved();
      } catch (error) { alert(`Não foi possível excluir ${catalog.label}: ${saveError(error)}`); }
    },
    showTimeMonth() { timeMonth = iso(new Date()).slice(0, 7); section = "Horas trabalhadas"; render(); },
    timeMonth(month) {
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) { alert("Informe um mês válido."); render(); return; }
      timeMonth = month;
      render();
    },
    reportMonth(month) {
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) { alert("Informe um mês válido."); render(); return; }
      reportMonth = month;
      render();
    },
    async deleteTime(demandId, timeId) {
      if (!requireModule("tempos")) return;
      const item = state.times.find((entry) => entry.id === timeId && entry.demanda_id === demandId);
      if (!item) return alert("Registro de tempo não encontrado. Atualize a tela.");
      if (!confirm("Excluir este registro de tempo?")) return;
      const tenantId = state.tenantId;
      const request = generation;
      const form = document.getElementById("ass-demand-details");
      try {
        await execute(db().from("assessoria_tempos").delete().eq("tenant_id", tenantId)
          .eq("id", item.id).eq("versao", item.versao).select("id").single());
        if (request !== generation || current() !== tenantId) return;
        const reopen = form && document.getElementById("ass-demand-details") === form;
        if (reopen) closeM();
        if (await refreshSaved() && reopen && request === generation && current() === tenantId) await openDemand(demandId);
      } catch (error) { alert(`Não foi possível excluir o tempo: ${saveError(error)}`); }
    },
    calendarMode(mode) { calendarMode = mode; render(); },
    calendarFilter(type, value) {
      if (type === "category") calendarCategory = value;
      else if (type === "status") calendarStatus = value;
      render();
    },
    calendarDrag(event, index) {
      const entry = calendarEntries[index];
      if (!entry?.start || !can("agenda") || !can(entry.kind === "Follow-up" ? "followups" : "demandas")) return;
      draggedEntry = { entry, generation };
      event.dataTransfer.setData("text/plain", String(index));
      event.dataTransfer.effectAllowed = "move";
    },
    calendarEnd() { draggedEntry = null; },
    async calendarDrop(event, day, startHour) {
      event.preventDefault();
      const text = event.dataTransfer.getData("text/plain");
      if (!/^\d+$/.test(text)) return;
      const entry = draggedEntry?.entry;
      const dragGeneration = draggedEntry?.generation;
      draggedEntry = null;
      if (dragGeneration !== generation || entry !== calendarEntries[Number(text)] ||
        !entry?.start || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return;
      if (!requireModule("agenda") || !requireModule(entry.kind === "Follow-up" ? "followups" : "demandas")) return;
      const offset = event.clientY - event.currentTarget.getBoundingClientRect().top;
      const startMinutes = startHour * 60 + Math.round(offset / 18) * 15;
      if (startMinutes < 0 || startMinutes >= 1440) return alert("Selecione um horário válido.");
      const start = time(startMinutes);
      let update;
      let table;
      if (entry.kind !== "Follow-up") {
        const duration = mins(entry.end) - mins(entry.start);
        const finish = startMinutes + duration;
        if (finish >= 1440) return alert("A atividade precisa terminar no mesmo dia.");
        table = entry.kind === "Demanda" ? "assessoria_demandas" : "assessoria_ocorrencias";
        update = entry.kind === "Demanda" ? { execucao_em: day, inicio: start, termino: time(finish) }
          : { data: day, inicio: start, termino: time(finish), cancelada: false };
      } else {
        table = "assessoria_followups";
        update = { proximo_em: day, horario: start };
      }
      if (calendarConflict({ ...entry, day, start, end: update.termino }) &&
        !confirm("Há conflito de horário com outra atividade ou follow-up. Deseja continuar?")) return;
      try {
        if (entry.kind === "Recorrência") {
          const series = state.series.find((item) => item.id === entry.seriesId && item.versao === entry.version);
          if (!series) return alert("A série foi alterada. Atualize a agenda.");
          await saveOccurrence(series, entry.original, update);
        } else {
          await execute(db().from(table).update(update).eq("tenant_id", state.tenantId)
            .eq("id", entry.id).eq("versao", entry.version).select("id").single());
        }
        await refreshSaved();
      } catch (error) {
        alert(`Não foi possível reagendar: ${saveError(error)}`);
      }
    },
    calendarSelect(day) { calendarDay = day; calendarMode = "Dia"; render(); },
    calendarToday() { calendarDay = iso(new Date()); render(); },
    calendarShift(amount) {
      const currentDay = new Date(`${calendarDay}T12:00:00`);
      if (calendarMode === "Mês" || calendarMode === "Lista") {
        calendarDay = iso(new Date(currentDay.getFullYear(), currentDay.getMonth() + amount, 1, 12));
      } else {
        currentDay.setDate(currentDay.getDate() + amount * (calendarMode === "Semana" ? 7 : 1));
        calendarDay = iso(currentDay);
      }
      render();
    },
    newForDay(day) { editDemand(undefined, day); },
    followupFilter(name) { followupFilter = name; render(); },
    filter(name) {
      if (name.startsWith("followups-")) { section = "Follow-ups"; demandFilter = ""; followupFilter = name.slice("followups-".length); }
      else if (name === "viagens-planejamento") { section = "Viagens"; tripFilter = "Em planejamento"; }
      else { section = "Central de demandas"; demandFilter = name; }
      render();
    },
    async addCategory(event) {
      event.preventDefault();
      if (!requireModule("categorias")) return;
      const nome = new FormData(event.target).get("nome").trim();
      if (!nome) return alert("Informe o nome da categoria.");
      try {
        await execute(db().from("assessoria_categorias").insert({ tenant_id: state.tenantId, nome }));
        await refreshSaved();
      } catch (error) { alert(`Não foi possível adicionar a categoria: ${error.message}`); }
    },
    async renameCategory(id) {
      if (!requireModule("categorias")) return;
      const item = state.categories.find((category) => category.id === id);
      if (!item) return alert("Categoria não encontrada.");
      const nome = prompt("Novo nome da categoria:", item.nome);
      if (nome === null) return;
      if (!nome.trim()) return alert("Informe o nome da categoria.");
      try {
        await execute(db().rpc("renomear_categoria_assessoria", { p_id: id, p_nome: nome }));
        await refreshSaved();
      } catch (error) { alert(`Não foi possível renomear a categoria: ${error.message}`); }
    },
    async deleteCategory(id) {
      if (!requireModule("categorias")) return;
      const item = state.categories.find((category) => category.id === id);
      if (!item || !confirm(`Excluir a categoria "${item.nome}"? As demandas existentes manterão o nome.`)) return;
      try {
        await execute(db().from("assessoria_categorias").delete().eq("tenant_id", state.tenantId).eq("id", id).select("id").single());
        await refreshSaved();
      } catch (error) { alert(`Não foi possível excluir a categoria: ${error.message}`); }
    },
    async deleteModel(id) {
      if (!requireModule("checklists")) return;
      const model = state.models.find((item) => item.id === id);
      if (!model || !confirm(`Excluir o modelo "${model.nome}"? Os checklists existentes não serão alterados.`)) return;
      try {
        await execute(db().from("assessoria_modelos").delete().eq("tenant_id", state.tenantId).eq("id", id).select("id").single());
        await refreshSaved();
      } catch (error) { alert(`Não foi possível excluir o modelo: ${error.message}`); }
    },
    async addStep(demandId) {
      if (!requireModule("checklists")) return;
      const descricao = prompt("Descrição da etapa:");
      if (descricao === null) return;
      if (!descricao.trim() || descricao.trim().length > 500) return alert("Informe uma etapa de até 500 caracteres.");
      try {
        await execute(db().rpc("adicionar_etapa_assessoria", { p_demanda: demandId, p_descricao: descricao.trim() }));
        closeM();
        if (await refreshSaved()) await openDemand(demandId);
      } catch (error) { alert(`Não foi possível adicionar a etapa: ${error.message}`); }
    },
    async editStep(demandId, id) {
      if (!requireModule("checklists")) return;
      const step = state.checklist.find((item) => item.id === id && item.demanda_id === demandId);
      if (!step) return alert("Etapa não encontrada.");
      const descricao = prompt("Descrição da etapa:", step.descricao);
      if (descricao === null) return;
      if (!descricao.trim() || descricao.trim().length > 500) return alert("Informe uma etapa de até 500 caracteres.");
      try {
        await execute(db().from("assessoria_checklist").update({ descricao: descricao.trim() })
          .eq("tenant_id", state.tenantId).eq("id", id).select("id").single());
        closeM();
        if (await refreshSaved()) await openDemand(demandId);
      } catch (error) { alert(`Não foi possível editar a etapa: ${error.message}`); }
    },
    async toggleStep(demandId, id, checked) {
      if (!requireModule("checklists")) return;
      try {
        await execute(db().from("assessoria_checklist").update({ concluido: checked })
          .eq("tenant_id", state.tenantId).eq("id", id).select("id").single());
        closeM();
        if (await refreshSaved()) await openDemand(demandId);
      } catch (error) {
        alert(`Não foi possível atualizar a etapa: ${error.message}`);
        closeM();
        await openDemand(demandId);
      }
    },
    async moveStep(demandId, id, direction) {
      if (!requireModule("checklists")) return;
      try {
        await execute(db().rpc("mover_etapa_assessoria", { p_id: id, p_direcao: direction }));
        closeM();
        if (await refreshSaved()) await openDemand(demandId);
      } catch (error) { alert(`Não foi possível reorganizar a etapa: ${error.message}`); }
    },
    async deleteStep(demandId, id) {
      if (!requireModule("checklists")) return;
      if (!confirm("Excluir esta etapa do checklist?")) return;
      try {
        await execute(db().from("assessoria_checklist").delete().eq("tenant_id", state.tenantId).eq("id", id).select("id").single());
        closeM();
        if (await refreshSaved()) await openDemand(demandId);
      } catch (error) { alert(`Não foi possível excluir a etapa: ${error.message}`); }
    },
  };
  const nav = document.createElement("button");
  nav.id = "assessoria-nav";
  nav.type = "button";
  nav.hidden = true;
  nav.textContent = "Assessoria";
  nav.addEventListener("click", () => window.LMCAssessoria.open());
  $("nav").append(nav);
  render = function () {
    updateLegacyNavigation();
    if (page === "Assessoria") renderAssessoria();
    else if (legacyModules.some(([, label]) => label === page) &&
      !legacyAllowed(legacyModules.find(([, label]) => label === page)[0]) && !(page === "Agenda" && can("agenda"))) {
      $("view").innerHTML = state?.error
        ? `<p role="alert">${esc(state.error)}</p><button type="button" onclick="LMCAssessoria.tenantChanged()">Tentar novamente</button>`
        : `<p role="status">${state?.loading ? "Carregando configuração dos módulos…" : "Este módulo está desativado para o contratante."}</p>`;
    } else if (page === "Visão geral" && !legacyAllowed("atServicos")) {
      $("view").innerHTML = `<section class="hero"><div class="eyebrow">Espaço de trabalho</div><h1>${esc(window.LMCAuth.currentTenantName())}</h1><p class="muted">${state?.loading ? "Carregando configuração dos módulos…" : state?.error ? esc(state.error) : "Selecione um módulo disponível no menu."}</p></section>`;
    }
    else previousRender();
    if (page !== "Assessoria" && state?.error) {
      $("view").insertAdjacentHTML("afterbegin", `<div class="note" role="alert">${esc(state.error)} <button type="button" onclick="LMCAssessoria.tenantChanged()">Tentar novamente</button></div>`);
    }
    window.LMCAuth.syncCompanyTabs?.();
  };
  if (current()) tenantChanged();
})();
