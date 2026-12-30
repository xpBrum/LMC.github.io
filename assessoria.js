(() => {
  const previousRender = render;
  const statuses = ["Recebida", "Programada", "Em andamento", "Aguardando terceiros",
    "Aguardando contratante", "Aguardando aprovação", "Aguardando pagamento", "Concluída", "Cancelada"];
  const followupStatuses = ["Pendente", "Contato realizado", "Aguardando retorno", "Respondido",
    "Reprogramado", "Concluído", "Cancelado"];
  let state;
  let generation = 0;
  let section = "Visão geral";
  let calendarMode = "Semana";
  let calendarDay = "";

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

  function reset() {
    generation++;
    state = null;
    section = "Visão geral";
    const nav = document.getElementById("assessoria-nav");
    if (nav) nav.hidden = true;
  }

  async function tenantChanged() {
    reset();
    const tenantId = current();
    if (!tenantId) return;
    const request = generation;
    state = { tenantId, loading: true, config: null, access: false, demands: [], followups: [], categories: [], models: [], checklist: [], error: "" };
    const nav = document.getElementById("assessoria-nav");
    if (nav) nav.hidden = !superadmin();
    if (page === "Assessoria") render();
    try {
      const [config, access] = await Promise.all([
        db().from("assessoria_config").select("*").eq("tenant_id", tenantId).maybeSingle(),
        db().rpc("pode_acessar_assessoria", { p_tenant: tenantId }),
      ]);
      if (config.error) throw config.error;
      if (access.error) throw access.error;
      if (request !== generation || current() !== tenantId) return;
      state.config = config.data;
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
    if (page === "Assessoria") render();
  }

  async function loadData(request = generation) {
    const tenantId = state.tenantId;
    const records = await Promise.all([
      fetchRows("assessoria_demandas", "id", tenantId, request, false),
      fetchRows("assessoria_followups", "proximo_em", tenantId, request),
      fetchRows("assessoria_categorias", "nome", tenantId, request),
      fetchRows("assessoria_modelos", "nome", tenantId, request),
      fetchRows("assessoria_checklist", "posicao", tenantId, request),
    ]);
    if (request !== generation || tenantId !== current()) return;
    [state.demands, state.followups, state.categories, state.models, state.checklist] = records;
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

  function dashboard() {
    const demands = state.demands;
    const today = iso(new Date());
    const delayed = state.followups.filter((f) =>
      f.proximo_em < today && !["Concluído", "Cancelado", "Reprogramado"].includes(f.status));
    const tiles = [
      ["Demandas recebidas", demands.filter((d) => d.status === "Recebida").length, "Recebida"],
      ["Em andamento", demands.filter((d) => d.status === "Em andamento").length, "Em andamento"],
      ["Concluídas", demands.filter((d) => d.status === "Concluída").length, "Concluída"],
      ["Atrasadas", demands.filter(isLate).length, "atrasada"],
      ["Aguardando retorno", demands.filter((d) => d.status === "Aguardando terceiros").length, "Aguardando terceiros"],
      ["Aguardando aprovação", demands.filter((d) => d.status === "Aguardando aprovação").length, "Aguardando aprovação"],
      ["Follow-ups do dia", state.followups.filter((f) => f.proximo_em === today && !["Concluído", "Cancelado"].includes(f.status)).length, "followups-hoje"],
      ["Follow-ups atrasados", delayed.length, "followups-atrasados"],
    ];
    return `<h3>Visão geral</h3><div class="grid">${tiles.map(([label, count, filter]) =>
      `<button type="button" class="panel" onclick="LMCAssessoria.filter('${filter}')"><b>${esc(label)}</b><div class="metric">${count}</div></button>`).join("")}</div>`;
  }

  let demandFilter = "";
  let followupFilter = "";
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
    const entries = [
      ...state.demands.filter((d) => d.execucao_em && !["Cancelada", "Concluída"].includes(d.status))
        .map((d) => ({ day: d.execucao_em, start: d.inicio?.slice(0, 5), end: d.termino?.slice(0, 5),
          label: d.titulo, demandId: d.id, kind: "Demanda", status: statusLabel(d.status) })),
      ...state.followups.filter((f) => !["Cancelado", "Concluído"].includes(f.status)).map((f) =>
        ({ day: f.proximo_em, start: f.horario?.slice(0, 5), label: f.assunto || "Follow-up",
          demandId: f.demanda_id, kind: "Follow-up", status: f.status })),
    ].filter((entry) => days.includes(entry.day))
      .sort((a, b) => a.day.localeCompare(b.day) || (a.start || "").localeCompare(b.start || ""));
    const card = (entry) => `<button type="button" class="sa-event" style="--event-color:${entry.kind === "Follow-up" ? "#598997" : esc(state.config.cor)}" onclick="LMCAssessoria.openDemand(${entry.demandId})">${esc(entry.start || "Sem horário")} · ${esc(entry.kind)}<strong>${esc(entry.label)}</strong><small>${esc(entry.status)}</small></button>`;
    const controls = `<div class="sa-toolbar"><div class="sa-period"><button type="button" onclick="LMCAssessoria.calendarShift(-1)" aria-label="Período anterior">‹</button><b>${esc(selected.toLocaleDateString("pt-BR", { month: "long", year: "numeric" }))}</b><button type="button" onclick="LMCAssessoria.calendarShift(1)" aria-label="Próximo período">›</button><button type="button" onclick="LMCAssessoria.calendarToday()">Hoje</button></div><div class="sa-views">${["Dia", "Semana", "Mês", "Lista"].map((mode) =>
      `<button type="button" aria-pressed="${calendarMode === mode}" onclick="LMCAssessoria.calendarMode('${mode}')">${mode}</button>`).join("")}</div></div>`;
    let content;
    if (calendarMode === "Lista") {
      content = entries.map((entry) => `<div class="sa-list-row"><time>${esc(showDate(entry.day))}</time>${card(entry)}</div>`).join("") || "<p>Nenhuma atividade neste período.</p>";
    } else if (calendarMode === "Mês") {
      const offset = (new Date(`${days[0]}T12:00:00`).getDay() + 6) % 7;
      content = `<div class="sa-scroll"><div class="sa-month">${["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"].map((day) => `<b>${day}</b>`).join("")}${"<div></div>".repeat(offset)}${days.map((day) => `<div class="sa-month-day"><button type="button" onclick="LMCAssessoria.calendarSelect('${day}')">${Number(day.slice(-2))}</button>${entries.filter((entry) => entry.day === day).map(card).join("")}</div>`).join("")}</div></div>`;
    } else {
      const columns = days.map((day) => {
        const label = new Date(`${day}T12:00:00`).toLocaleDateString("pt-BR", { weekday: "short", day: "numeric" });
        const dayEntries = entries.filter((entry) => entry.day === day);
        const untimed = dayEntries.filter((entry) => !entry.start);
        const timed = dayEntries.filter((entry) => entry.start);
        return `<div class="panel" style="min-width:145px"><b>${esc(label)}</b><p><button type="button" onclick="LMCAssessoria.newForDay('${day}')">+ Demanda</button></p>${untimed.length ? `<small>Sem horário definido</small>${untimed.map(card).join("")}` : ""}${timed.map((entry) => `<div style="margin-top:8px">${card(entry)}${entry.end ? `<small>até ${esc(entry.end)}</small>` : ""}</div>`).join("") || (!untimed.length ? '<p class="muted">Sem atividades</p>' : "")}</div>`;
      }).join("");
      content = `<div class="sa-scroll"><div style="display:grid;grid-template-columns:repeat(${days.length},minmax(145px,1fr));gap:8px">${columns}</div></div>`;
    }
    return `<h3>Agenda operacional</h3><section class="sa-calendar">${controls}<p class="muted">Demandas e follow-ups usam os mesmos registros da central. Esta versão ainda não inclui grade horária, arrastar, recorrência ou lembretes.</p>${content}</section>`;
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
    $("view").innerHTML = `<div class="row between"><div><h2>Assessoria executiva e pessoal</h2><p class="muted">${esc(window.LMCAuth.currentTenantName())}</p></div><div class="row">${configButton}<a href="https://www.icloud.com/calendar/" target="_blank" rel="noopener noreferrer">${calendarName}</a></div></div>
      <p class="note">Versão inicial: anexos, lembretes, recorrências, integração com a agenda geral e os demais módulos ainda não estão disponíveis.</p>
      <div class="row">${["Visão geral", "Agenda operacional", "Central de demandas", "Follow-ups", "Categorias", "Checklists"].map((name) =>
        `<button type="button" ${section === name ? 'class="primary"' : ""} onclick="LMCAssessoria.section('${name}')">${name}</button>`).join("")}</div>
      ${section === "Visão geral" ? dashboard() : section === "Agenda operacional" ? calendar() : section === "Central de demandas" ? demands() : section === "Follow-ups" ? followups() : section === "Categorias" ? categories() : models()}`;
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

  function localDateTime(value) {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return `${iso(date)}T${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  }

  function editDemand(id, day) {
    const item = id ? state.demands.find((entry) => entry.id === id) : null;
    if (id && !item) return alert("Demanda não encontrada. Atualize a tela.");
    const data = item ? { ...item, recebido_em: localDateTime(item.recebido_em), prazo: localDateTime(item.prazo) }
      : { recebido_em: localDateTime(new Date().toISOString()), prioridade: "Normal", status: "Recebida", minutos: 0 };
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
      ${select("status", "Situação", statuses, data.status)}${field("proxima_acao", "Próxima ação", data)}
      ${textArea("observacoes", "Observações", data)}${field("minutos", "Tempo dedicado (minutos)", data, "number")}
      <button class="primary">Salvar</button></form>`);
    const form = $("form");
    form.onsubmit = async (event) => {
      event.preventDefault();
      const f = Object.fromEntries(new FormData(form));
      if (!f.titulo.trim() || !f.recebido_em) return alert("Informe o título e a data de recebimento.");
      if (!Number.isInteger(Number(f.minutos)) || Number(f.minutos) < 0) return alert("Informe o tempo em minutos, sem valores negativos.");
      if ((f.inicio || f.termino) && (!f.execucao_em || !f.inicio || !f.termino || f.inicio >= f.termino)) {
        return alert("Informe data e horários válidos de início e término.");
      }
      const row = { ...f, titulo: f.titulo.trim(), tenant_id: state.tenantId,
        recebido_em: new Date(f.recebido_em).toISOString(), prazo: f.prazo ? new Date(f.prazo).toISOString() : null,
        execucao_em: f.execucao_em || null, inicio: f.inicio || null, termino: f.termino || null,
        minutos: Number(f.minutos), concluido_em: f.status === "Concluída" ? (item?.concluido_em || new Date().toISOString()) : null };
      try {
        form.querySelector("button").disabled = true;
        const table = db().from("assessoria_demandas");
        await execute(id ? table.update(row).eq("tenant_id", state.tenantId).eq("id", id).eq("versao", item.versao).select("id").single()
          : table.insert(row).select("id").single());
        closeM();
        await refreshSaved();
      } catch (error) {
        alert(`Não foi possível salvar a demanda: ${saveError(error)}`);
        form.querySelector("button").disabled = false;
      }
    };
  }

  async function openDemand(id) {
    const item = state.demands.find((entry) => entry.id === id);
    if (!item) return alert("Demanda não encontrada. Atualize a tela.");
    const request = generation;
    const tenantId = state.tenantId;
    try {
      const history = await fetchRows("assessoria_historico", "criado_em", tenantId, request, false, id);
      if (request !== generation || tenantId !== current()) return;
      const list = state.followups.filter((f) => f.demanda_id === id);
      const checklist = state.checklist.filter((step) => step.demanda_id === id);
      show(`<h3>Demanda #${id} · ${value(item, "titulo")}</h3>
        <p>${esc(statusLabel(item.status))}${isLate(item) ? " · Atrasada" : ""} · Prazo: ${esc(showDate(item.prazo))}</p>
        <p>${value(item, "descricao")}</p><p><b>Próxima ação:</b> ${value(item, "proxima_acao")}</p>
        <div class="row"><button type="button" onclick="LMCAssessoria.editDemand(${id})">Editar demanda</button><button type="button" onclick="LMCAssessoria.editFollowup(${id})">+ Follow-up</button></div>
        <h3>Checklist</h3>${checklist.map((step, index) => `<div class="row panel">
          <label><input type="checkbox" style="width:auto" ${step.concluido ? "checked" : ""} onchange="LMCAssessoria.toggleStep(${id},'${step.id}',this.checked)"> ${value(step, "descricao")}</label>
          <button type="button" onclick="LMCAssessoria.editStep(${id},'${step.id}')">Editar</button>
          <button type="button" ${index === 0 ? "disabled" : ""} onclick="LMCAssessoria.moveStep(${id},'${step.id}',-1)">↑</button>
          <button type="button" ${index === checklist.length - 1 ? "disabled" : ""} onclick="LMCAssessoria.moveStep(${id},'${step.id}',1)">↓</button>
          <button type="button" class="danger" onclick="LMCAssessoria.deleteStep(${id},'${step.id}')">Excluir</button></div>`).join("") || "<p>Nenhuma etapa.</p>"}
        <button type="button" onclick="LMCAssessoria.addStep(${id})">+ Etapa</button>
        <h3>Follow-ups</h3>${list.map((f) => `<div class="panel"><b>${value(f, "assunto")}</b> · ${esc(showDate(f.proximo_em))} · ${value(f, "responsavel")} · ${value(f, "status")} <button type="button" onclick="LMCAssessoria.editFollowup(${id},'${f.id}')">Editar</button></div>`).join("") || "<p>Nenhum acompanhamento.</p>"}
        <h3>Histórico</h3><form id="ass-history-form"><label for="ass-history-text">Novo registro</label><textarea id="ass-history-text" name="descricao" required></textarea><button>Registrar</button></form>
        ${history.map((h) => `<div class="panel"><b>${esc(showDate(h.criado_em))} · ${value(h, "tipo")}</b><p>${value(h, "descricao")}</p>${Object.keys(h.detalhes || {}).length ? `<details><summary>Detalhes da alteração</summary><pre style="white-space:pre-wrap">${esc(JSON.stringify(h.detalhes, null, 2))}</pre></details>` : ""}</div>`).join("")}`);
      $("ass-history-form").onsubmit = async (event) => {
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

  function editFollowup(demandId, followupId) {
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
      show(`<h3>Modalidade e acesso</h3><form id="form">
        <label for="ass-modalidade">Modalidade de prestação de serviços</label><select id="ass-modalidade" name="modalidade">
          ${[["atendimento", "Gestão de atendimento ao cliente"], ["assessoria", "Assessoria executiva e pessoal"], ["integrada", "Gestão integrada"]].map(([key, label]) =>
            `<option value="${key}"${config.modalidade === key ? " selected" : ""}>${label}</option>`).join("")}</select>
        <label for="ass-cor">Cor do contratante</label><input id="ass-cor" name="cor" type="color" value="${esc(config.cor)}">
        <h3>Administradores autorizados</h3><p class="muted">Somente administradores marcados e a superadmin podem acessar a assessoria.</p>
        ${admins.map((admin) => `<label><input type="checkbox" name="admin" value="${esc(admin.id)}" ${granted.has(admin.id) ? "checked" : ""} style="width:auto"> ${esc(admin.email || admin.id)}${admin.active ? "" : " (desativado)"}</label>`).join("") || "<p>Nenhum administrador cadastrado.</p>"}
        <p class="muted">A alteração de modalidade não remove os dados existentes.</p><button class="primary">Salvar</button></form>`);
      const form = $("form");
      form.onsubmit = async (event) => {
        event.preventDefault();
        const values = new FormData(form);
        const selected = new Set(values.getAll("admin"));
        try {
          form.querySelector("button").disabled = true;
          await execute(db().rpc("salvar_config_assessoria", { p_tenant: tenantId,
            p_modalidade: values.get("modalidade"), p_cor: values.get("cor"),
            p_modulos: config.modulos || {},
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
    configure,
    editDemand,
    openDemand,
    editFollowup,
    editModel,
    open() { page = "Assessoria"; section = "Visão geral"; render(); },
    section(name) { section = name; demandFilter = ""; followupFilter = ""; render(); },
    calendarMode(mode) { calendarMode = mode; render(); },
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
      else { section = "Central de demandas"; demandFilter = name; }
      render();
    },
    async addCategory(event) {
      event.preventDefault();
      const nome = new FormData(event.target).get("nome").trim();
      if (!nome) return alert("Informe o nome da categoria.");
      try {
        await execute(db().from("assessoria_categorias").insert({ tenant_id: state.tenantId, nome }));
        await refreshSaved();
      } catch (error) { alert(`Não foi possível adicionar a categoria: ${error.message}`); }
    },
    async renameCategory(id) {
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
      const item = state.categories.find((category) => category.id === id);
      if (!item || !confirm(`Excluir a categoria "${item.nome}"? As demandas existentes manterão o nome.`)) return;
      try {
        await execute(db().from("assessoria_categorias").delete().eq("tenant_id", state.tenantId).eq("id", id).select("id").single());
        await refreshSaved();
      } catch (error) { alert(`Não foi possível excluir a categoria: ${error.message}`); }
    },
    async deleteModel(id) {
      const model = state.models.find((item) => item.id === id);
      if (!model || !confirm(`Excluir o modelo "${model.nome}"? Os checklists existentes não serão alterados.`)) return;
      try {
        await execute(db().from("assessoria_modelos").delete().eq("tenant_id", state.tenantId).eq("id", id).select("id").single());
        await refreshSaved();
      } catch (error) { alert(`Não foi possível excluir o modelo: ${error.message}`); }
    },
    async addStep(demandId) {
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
      try {
        await execute(db().rpc("mover_etapa_assessoria", { p_id: id, p_direcao: direction }));
        closeM();
        if (await refreshSaved()) await openDemand(demandId);
      } catch (error) { alert(`Não foi possível reorganizar a etapa: ${error.message}`); }
    },
    async deleteStep(demandId, id) {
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
    if (page === "Assessoria") renderAssessoria();
    else previousRender();
  };
  if (current()) tenantChanged();
})();
