function validDateTime(value, isDate) {
  const match = (isDate ? /^(\d{4})-(\d{2})-(\d{2})$/ :
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(Z)?$/).exec(value);
  if (!match) return false;
  const [, year, month, day, hour = "0", minute = "0", second = "0"] = match;
  const date = new Date(0);
  date.setUTCFullYear(Number(year), Number(month) - 1, Number(day));
  date.setUTCHours(Number(hour), Number(minute), Number(second), 0);
  return date.getUTCFullYear() === Number(year) && date.getUTCMonth() === Number(month) - 1 &&
    date.getUTCDate() === Number(day) && date.getUTCHours() === Number(hour) &&
    date.getUTCMinutes() === Number(minute) && date.getUTCSeconds() === Number(second);
}

function readTime(property) {
  if (!property) throw new Error("Compromisso sem data obrigatória.");
  const time = property.getFirstValue();
  if (!time || typeof time.isDate !== "boolean" || typeof time.toString !== "function") {
    throw new Error("Data iCalendar inválida.");
  }
  const value = time.toString();
  if (!validDateTime(value, time.isDate)) throw new Error("Data iCalendar inválida.");
  const timezone = property.getParameter("tzid");
  if (timezone !== undefined && (typeof timezone !== "string" || !timezone || time.isDate || value.endsWith("Z"))) {
    throw new Error("Fuso horário iCalendar inválido.");
  }
  return { value, type: time.isDate ? "date" : "date-time", timezone: timezone ?? (value.endsWith("Z") ? "UTC" : null) };
}

export function readCalendarObject(ICAL, raw) {
  if (!ICAL || typeof ICAL.parse !== "function" || typeof ICAL.Component !== "function" ||
      typeof raw !== "string" || !raw.trim() || raw.length > 1024 * 1024) {
    throw new TypeError("Objeto iCalendar inválido.");
  }
  const calendar = new ICAL.Component(ICAL.parse(raw));
  if (calendar.name !== "vcalendar") throw new Error("Calendário iCalendar inválido.");
  if (calendar.getAllSubcomponents().some((part) => !["vevent", "vtimezone"].includes(part.name))) {
    return { supported: false, reason: "other-components" };
  }
  const events = calendar.getAllSubcomponents("vevent");
  if (events.length !== 1) return { supported: false, reason: "multi-event-or-recurrence" };
  const event = events[0];
  if (["rrule", "rdate", "exdate", "recurrence-id"].some((key) => event.hasProperty(key))) {
    return { supported: false, reason: "recurrence" };
  }
  if (["uid", "dtstart", "dtend", "summary", "duration"].some((key) => event.getAllProperties(key).length > 1)) {
    throw new Error("Propriedade iCalendar duplicada.");
  }
  const uid = event.getFirstPropertyValue("uid");
  if (typeof uid !== "string" || !uid.trim()) throw new Error("Compromisso sem identificador iCalendar.");
  if (event.hasProperty("duration") || !event.hasProperty("dtend")) {
    return { supported: false, reason: "duration-or-missing-end" };
  }
  const start = readTime(event.getFirstProperty("dtstart"));
  const end = readTime(event.getFirstProperty("dtend"));
  if (start.type !== end.type || start.timezone !== end.timezone) {
    return { supported: false, reason: "different-time-types-or-zones" };
  }
  if (start.value >= end.value) throw new Error("Período iCalendar inválido.");
  const summary = event.getFirstPropertyValue("summary");
  if (summary !== null && typeof summary !== "string") throw new Error("Título iCalendar inválido.");
  return { supported: true, uid, summary: summary ?? "", start, end };
}
