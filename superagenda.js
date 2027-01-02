(() => {
  const originalAgenda = agenda;
  const originalGo = go;
  const originalRender = render;
  const colors = ["#79658f", "#ad7687", "#598997", "#8a794f", "#667c69", "#986f5b"];
  let companies = null;
  let loading = false;
  let error = "";
  let executiveError = "";
  let generation = 0;
  let tenant = "";
  let filter = "";
  let view = "Semana";
  let entries = [];
  let executiveData = null;
  let managementOpen = false;

  function reset() {
    generation++;
    companies = null;
    loading = false;
    error = "";
    executiveError = "";
    tenant = "";
    filter = "";
    entries = [];
    executiveData = null;
    managementOpen = false;
  }

  async function load() {
    const request = ++generation;
    const current = window.LMCAuth.currentTenantId();
    tenant = current;
    loading = true;
    error = "";
    executiveError = "";
    try {
      const executiveRequest = window.LMCAssessoria?.generalCalendar
        ? window.LMCAssessoria.generalCalendar()
        : Promise.resolve({ events: [], colors: {} });
      const [result, executiveResult] = await Promise.all([
        window.LMCAuth.loadAgendaCompanies(),
        executiveRequest.then((data) => ({ data }), (reason) => ({ error: reason })),
      ]);
      if (request !== generation || current !== window.LMCAuth.currentTenantId()) return;
      const executive = executiveResult.data || { events: [], colors: {} };
      executiveData = executive;
      if (executiveResult.error) executiveError = executiveResult.error.message || String(executiveResult.error);
      companies = result.map((company) => ({
        ...company,
        color: executive.colors[company.id],
        executiveEvents: executive.events.filter((event) => event.tenantId === company.id),
      }));
    } catch (reason) {
      if (request !== generation || current !== window.LMCAuth.currentTenantId()) return;
      error = reason.message || "Erro desconhecido ao carregar as agendas.";
    }
    if (request !== generation) return;
    loading = false;
    if (page === "Início") render();
  }

  function dayDate(value) {
    return new Date(`${value}T12:00:00`);
  }

  function moveDay(value, amount) {
    const result = dayDate(value);
    result.setDate(result.getDate() + amount);
    return iso(result);
  }

  function visibleDays() {
    if (view === "Dia") return [selectedDay];
    if (view === "Semana") {
      const selected = dayDate(selectedDay);
      const monday = moveDay(selectedDay, -((selected.getDay() + 6) % 7));
      return Array.from({ length: 7 }, (_, index) => moveDay(monday, index));
    }
    const first = new Date(date.getFullYear(), date.getMonth(), 1, 12);
    return Array.from({ length: new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate() },
      (_, index) => iso(new Date(first.getFullYear(), first.getMonth(), index + 1, 12)));
  }

  function validTime(value) {
    return typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
  }

  function eventTitle(event) {
    return event.client || event.notes || event.service || event.kind || "Agendamento";
  }

  function collect(local = false) {
    entries = [];
    const current = window.LMCAuth.currentTenantId();
    const localAllowed = window.LMCAssessoria?.legacyAllowed?.("atAgenda") !== false;
    const selectedCompanies = local
      ? [{ id: current, name: window.LMCAuth.currentTenantName(),
        events: localAllowed ? D.events : [], executiveEvents: window.LMCAssessoria?.companyCalendar?.(visibleDays()) || [] }]
      : companies;
    selectedCompanies.forEach((company, colorIndex) => {
      const events = local ? company.events : company.id === current ? D.events : company.events;
      const recurring = !local && window.LMCAssessoria?.expandGeneral && executiveData
        ? window.LMCAssessoria.expandGeneral(executiveData, company.id, visibleDays()) : [];
      const combined = [...(Array.isArray(events) ? events : []), ...(company.executiveEvents || []), ...recurring];
      combined.forEach((event, index) => {
        if (event && event.status !== "Cancelado" && (local || !filter || company.id === filter)) {
          const color = /^#[0-9a-f]{6}$/i.test(company.color || "") ? company.color : colors[colorIndex % colors.length];
          entries.push({ event, index, company, color });
        }
      });
    });
    entries.sort((a, b) => String(a.event.date || "").localeCompare(String(b.event.date || ""))
      || String(a.event.start || "").localeCompare(String(b.event.start || "")));
  }

  function card(entry, extra = "") {
    const index = entries.indexOf(entry);
    const label = `${entry.event.start || "Sem horário"} · ${eventTitle(entry.event)} · ${entry.company.name}`;
    return `<button type="button" class="sa-event" style="--event-color:${entry.color};${extra}" onclick="LMCSuperAgenda.open(${index})" aria-label="${esc(label)}"><span>${esc(entry.event.start || "Sem horário")}</span><strong>${esc(eventTitle(entry.event))}</strong><small>${esc(entry.company.name)}</small></button>`;
  }

  function timeline(days) {
    const relevant = entries.filter(({ event }) => days.includes(event.date));
    const scheduled = relevant.filter(({ event }) => validTime(event.start) &&
      ((!event.end) || (validTime(event.end) && mins(event.end) > mins(event.start))));
    const endMinute = (event) => event.end ? mins(event.end) : Math.min(1440, mins(event.start) + 15);
    const start = Math.min(8 * 60, ...scheduled.map(({ event }) => Math.floor(mins(event.start) / 60) * 60));
    const end = Math.max(19 * 60, ...scheduled.map(({ event }) => Math.ceil(endMinute(event) / 60) * 60));
    const height = (end - start) / 60 * 72;
    const labels = Array.from({ length: (end - start) / 60 }, (_, i) =>
      `<span style="top:${i * 72}px">${time(start + i * 60)}</span>`).join("");
    const columns = days.map((day) => {
      const dayEvents = scheduled.filter(({ event }) => event.date === day);
      const groups = [];
      let group = [];
      let groupEnd = -1;
      for (const entry of dayEvents) {
        const from = mins(entry.event.start);
        if (group.length && from >= groupEnd) {
          groups.push(group);
          group = [];
          groupEnd = -1;
        }
        group.push(entry);
        groupEnd = Math.max(groupEnd, endMinute(entry.event));
      }
      if (group.length) groups.push(group);
      const cards = groups.flatMap((overlap) => {
        const lanes = [];
        const placements = overlap.map((entry) => {
          let lane = lanes.findIndex((finish) => finish <= mins(entry.event.start));
          if (lane < 0) lane = lanes.length;
          lanes[lane] = endMinute(entry.event);
          return { entry, lane };
        });
        return placements.map(({ entry, lane }) => {
          const top = (mins(entry.event.start) - start) / 60 * 72;
          const eventHeight = Math.max(20, (endMinute(entry.event) - mins(entry.event.start)) / 60 * 72);
          return card(entry, `top:${top}px;height:${eventHeight}px;left:calc(${lane * 100 / lanes.length}% + 2px);width:calc(${100 / lanes.length}% - 4px)`);
        });
      }).join("");
      return `<div class="sa-day-column" style="height:${height}px">${cards}</div>`;
    }).join("");
    const missing = relevant.length - scheduled.length;
    const untimed = relevant.filter(({ event }) => !event.start);
    return `${untimed.length ? `<h3>Sem horário definido</h3><div class="sa-list">${untimed.map((entry) => `<div class="sa-list-row"><time>${esc(dayDate(entry.event.date).toLocaleDateString("pt-BR"))}</time>${card(entry)}</div>`).join("")}</div>` : ""}
      <div class="sa-scroll"><div class="sa-timeline ${days.length === 1 ? "sa-single" : ""}" style="--day-count:${days.length}">
      <div></div>${days.map((day) => `<button type="button" class="sa-day-heading" onclick="LMCSuperAgenda.day('${day}')">${esc(dayDate(day).toLocaleDateString("pt-BR", { weekday: "short", day: "numeric" }).replace(".", ""))}</button>`).join("")}
      <div class="sa-hours" style="height:${height}px">${labels}</div>${columns}</div></div>
      ${missing > untimed.length ? `<p role="status">Há ${missing - untimed.length} registro(s) com horário inválido. Consulte a visão Lista.</p>` : ""}`;
  }

  function month(days) {
    const offset = (dayDate(days[0]).getDay() + 6) % 7;
    return `<div class="sa-scroll"><div class="sa-month">${["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"].map((day) => `<b>${day}</b>`).join("")}${"<div></div>".repeat(offset)}${days.map((day) => `<div class="sa-month-day"><button type="button" onclick="LMCSuperAgenda.day('${day}')">${dayDate(day).getDate()}</button>${entries.filter(({ event }) => event.date === day).map((entry) => card(entry)).join("")}</div>`).join("")}</div></div>`;
  }

  function list(days) {
    const visible = entries.filter(({ event }) => days.includes(event.date));
    return visible.length ? `<div class="sa-list">${visible.map((entry) =>
      `<div class="sa-list-row"><time>${esc(dayDate(entry.event.date).toLocaleDateString("pt-BR"))}</time>${card(entry)}</div>`).join("")}</div>` : '<p class="sa-empty">Nenhum registro neste período.</p>';
  }

  function calendar(local = false) {
    if (!local && tenant && tenant !== window.LMCAuth.currentTenantId()) reset();
    if (!local && !companies && !loading && !error) load();
    const allowed = window.LMCAssessoria?.legacyAllowed?.("atAgenda") !== false;
    const headingHtml = heading(local ? "Agenda" : "Início", local ? "Acompanhe os compromissos desta empresa." : "Acompanhe os compromissos das empresas.",
      allowed ? btn("+ Novo agendamento", `eventEdit(-1,'${selectedDay}')`, "primary") : "");
    const controls = `<div class="sa-toolbar"><div class="sa-period"><button type="button" onclick="LMCSuperAgenda.shift(-1)" aria-label="Período anterior">‹</button><b>${esc(date.toLocaleDateString("pt-BR", { month: "long", year: "numeric" }))}</b><button type="button" onclick="LMCSuperAgenda.shift(1)" aria-label="Próximo período">›</button><button type="button" onclick="LMCSuperAgenda.today()">Hoje</button></div>
      <div class="sa-views" aria-label="Visualização da agenda">${["Dia", "Semana", "Mês", "Lista"].map((name) => `<button type="button" aria-pressed="${name === view}" onclick="LMCSuperAgenda.view('${name}')">${name}</button>`).join("")}</div></div>`;
    if (!local && loading) return headingHtml + controls + '<p role="status">Carregando agendas das empresas…</p>';
    if (!local && error) return headingHtml + controls + `<p role="alert">${esc(error)}</p><button type="button" onclick="LMCSuperAgenda.retry()">Tentar novamente</button>`;
    if (!local && !companies) return headingHtml + controls;
    collect(local);
    const options = (companies || []).map((company) => `<option value="${esc(company.id)}" ${filter === company.id ? "selected" : ""}>${esc(company.name)}</option>`).join("");
    const legend = (companies || []).filter((company) => !filter || filter === company.id).map((company) =>
      `<span><i style="background:${/^#[0-9a-f]{6}$/i.test(company.color || "") ? company.color : colors[companies.indexOf(company) % colors.length]}"></i>${esc(company.name)}</span>`).join("");
    const days = visibleDays();
    return headingHtml + `<section class="sa-calendar" aria-label="${local ? "Agenda da empresa" : "Agenda consolidada"}">${controls}
      ${!local && executiveError ? `<p role="alert">Não foi possível carregar as atividades da assessoria: ${esc(executiveError)}. Os compromissos de atendimento continuam disponíveis.</p>` : ""}
      ${local ? "" : `
      <div class="sa-filter"><label for="sa-company">Contratante</label><select id="sa-company" onchange="LMCSuperAgenda.filter(this.value)"><option value="">Todos</option>${options}</select><button type="button" onclick="LMCSuperAgenda.retry()">Atualizar</button></div>${allowed ? '<p class="sa-hint">Novos agendamentos são criados na empresa atual.</p>' : ""}
      <div class="sa-legend">${legend}</div>`}${view === "Mês" ? month(days) : view === "Lista" ? list(days) : timeline(days)}
      </section>${local && allowed ? `<details class="sa-management" ${managementOpen ? "open" : ""} ontoggle="LMCSuperAgenda.management(this.open)"><summary>Disponibilidade e gestão da empresa</summary>${originalAgenda()}</details>` : ""}`;
  }

  window.LMCSuperAgenda = {
    reset,
    management(open) { managementOpen = open; },
    retry() { companies = null; error = ""; load(); render(); },
    filter(value) { filter = value; render(); },
    view(value) { view = value; render(); },
    day(value) { view = "Dia"; pick(value); },
    today() { pick(iso(new Date())); },
    shift(amount) {
      const current = dayDate(selectedDay);
      if (view === "Mês" || view === "Lista") {
        pick(iso(new Date(current.getFullYear(), current.getMonth() + amount, 1, 12)));
      } else {
        pick(moveDay(selectedDay, amount * (view === "Semana" ? 7 : 1)));
      }
    },
    open(index) {
      const entry = entries[index];
      if (!entry) return;
      const current = window.LMCAuth.currentTenantId();
      if (entry.event.source === "assessoria" && entry.company.id === current) {
        window.LMCAssessoria.openFromGeneral(entry.event.demandId);
        return;
      }
      if (entry.company.id === current && window.LMCAssessoria?.legacyAllowed?.("atAgenda") !== false) {
        eventEdit(entry.index);
        return;
      }
      const event = entry.event;
      show(`<h3>Detalhes do compromisso</h3><p><b>Contratante:</b> ${esc(entry.company.name)}</p><p><b>Cliente / compromisso:</b> ${esc(eventTitle(event))}</p><p><b>Data:</b> ${esc(event.date)} · ${esc(event.start)}${event.end ? ` – ${esc(event.end)}` : ""}</p><p><b>Serviço:</b> ${esc(event.service || event.kind)}</p><p><b>Situação:</b> ${esc(event.status)}</p><p>${entry.company.id === current ? "A agenda de atendimento desta empresa está desativada." : "Para editar, selecione essa empresa nas abas superiores."}</p>`);
    },
  };
  go = function (name) {
    if (name === "Início" && !window.LMCAuth.isSuperadmin()) return;
    if (name === "Início" && page !== "Início") reset();
    originalGo(name);
  };
  agenda = function () { return calendar(true); };
  render = function () {
    if (page === "Início" && window.LMCAuth.isSuperadmin()) {
      $("crumb").textContent = page;
      [...$("nav").querySelectorAll("button")].forEach((button) => button.classList.remove("active"));
      $("view").innerHTML = calendar();
    } else {
      originalRender();
    }
    window.LMCAuth.syncCompanyTabs?.();
  };
})();
