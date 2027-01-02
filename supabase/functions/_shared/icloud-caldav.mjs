const ICLOUD_CALDAV_HOST = /^(?:caldav|p\d+-caldav)\.icloud\.com$/i;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const CALENDAR_QUERY = `<?xml version="1.0" encoding="utf-8"?>
<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:prop><d:getetag/><c:calendar-data/></d:prop>
  <c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"/></c:comp-filter></c:filter>
</c:calendar-query>`;

export function appleCalendarUrl(value) {
  const url = new URL(value);
  if (url.protocol !== "https:" || !ICLOUD_CALDAV_HOST.test(url.hostname) ||
      url.port || url.username || url.password || url.hash) {
    throw new Error("Endereço CalDAV do iCloud não autorizado.");
  }
  return url.href;
}

export function appleCalendarFetch(fetchImpl = globalThis.fetch) {
  return async (input, init = {}) => {
    let url = appleCalendarUrl(input);
    for (let redirects = 0; redirects <= 5; redirects++) {
      const response = await fetchImpl(url, { ...init, redirect: "manual" });
      if (!REDIRECT_STATUSES.has(response.status)) return response;
      const location = response.headers.get("location");
      if (!location) throw new Error("Redirecionamento iCloud sem destino.");
      const nextUrl = appleCalendarUrl(new URL(location, url).href);
      if (init.redirect === "manual") return response;
      if (response.status === 303 && init.method && init.method !== "GET") {
        throw new Error("Redirecionamento iCloud incompatível com a operação.");
      }
      if (redirects === 5) throw new Error("Limite de redirecionamentos do iCloud excedido.");
      url = nextUrl;
    }
    throw new Error("Redirecionamento iCloud inválido.");
  };
}

function requireCalendar(calendar) {
  if (!calendar || typeof calendar.url !== "string") {
    throw new TypeError("Agenda iCloud inválida.");
  }
  appleCalendarUrl(calendar.url);
}

function requireCalendarObject(calendarObject) {
  if (!calendarObject || typeof calendarObject.url !== "string" ||
      typeof calendarObject.etag !== "string" || !calendarObject.etag.trim() ||
      typeof calendarObject.data !== "string" || !calendarObject.data.trim()) {
    throw new TypeError("Compromisso iCloud ou versão inválida.");
  }
  appleCalendarUrl(calendarObject.url);
}

function requireResponse(response) {
  if (!response || !response.ok) {
    if (response?.status === 409 || response?.status === 412) {
      throw new Error("O compromisso foi alterado no iCloud. Atualize antes de tentar novamente.");
    }
    throw new Error(`O iCloud recusou a operação (HTTP ${response?.status ?? "desconhecido"}).`);
  }
}

function davText(value) {
  if (typeof value === "string") return value;
  if (value && typeof value._cdata === "string") return value._cdata;
  if (value && typeof value._text === "string") return value._text;
  return undefined;
}

async function readCalendarEvents(client, calendar) {
  requireCalendar(calendar);
  const collection = new URL(appleCalendarUrl(calendar.url));
  if (!collection.pathname.endsWith("/")) collection.pathname += "/";
  const responses = await client.davRequest({
    url: calendar.url,
    init: {
      method: "REPORT",
      headers: { depth: "1", "content-type": "application/xml; charset=utf-8" },
      body: CALENDAR_QUERY,
    },
  });
  if (!Array.isArray(responses) || responses.length === 0) {
    throw new Error("Resposta da agenda iCloud incompleta.");
  }
  if (responses.length === 1 && responses[0]?.ok && responses[0].status === 207 &&
      responses[0].raw?.multistatus && !responses[0].raw.multistatus.response) {
    return [];
  }
  const seen = new Set();
  return responses.map((response) => {
    if (!response?.ok || response.status < 200 || response.status >= 300 ||
        !response.raw?.multistatus || typeof response.href !== "string" || !response.href.trim()) {
      throw new Error("Não foi possível consultar a agenda iCloud integralmente.");
    }
    const url = new URL(response.href, collection);
    if (url.origin !== collection.origin || !url.pathname.startsWith(collection.pathname) ||
        url.pathname === collection.pathname || /%(?:2f|5c)/i.test(url.pathname)) {
      throw new Error("Compromisso iCloud fora da agenda selecionada.");
    }
    const event = {
      url: appleCalendarUrl(url.href),
      etag: davText(response.props?.getetag),
      data: davText(response.props?.calendarData),
    };
    requireCalendarObject(event);
    if (seen.has(event.url)) throw new Error("Compromisso iCloud duplicado na consulta.");
    seen.add(event.url);
    return event;
  });
}

export async function connectICloud({ username, password, DAVClient, fetchImpl }) {
  if (typeof username !== "string" || !username.trim() ||
      typeof password !== "string" || !password.trim() ||
      typeof DAVClient !== "function") {
    throw new TypeError("Informe a Conta Apple e uma senha específica de app.");
  }
  const client = new DAVClient({
    serverUrl: "https://caldav.icloud.com",
    credentials: { username: username.trim(), password },
    authMethod: "Basic",
    defaultAccountType: "caldav",
    fetch: appleCalendarFetch(fetchImpl),
  });
  await client.login();
  return {
    async calendars() {
      const calendars = await client.fetchCalendars();
      if (!Array.isArray(calendars)) throw new Error("Lista de agendas iCloud inválida.");
      calendars.forEach(requireCalendar);
      return calendars;
    },
    async events(calendar) {
      return readCalendarEvents(client, calendar);
    },
    async create(calendar, filename, data) {
      requireCalendar(calendar);
      if (typeof filename !== "string" || !/^[a-z0-9_-]+\.ics$/i.test(filename) ||
          typeof data !== "string" || !data.trim()) {
        throw new TypeError("Compromisso iCloud inválido.");
      }
      requireResponse(await client.createCalendarObject({ calendar, filename, iCalString: data }));
    },
    async update(calendarObject) {
      requireCalendarObject(calendarObject);
      requireResponse(await client.updateCalendarObject({ calendarObject }));
    },
  };
}
