const assert = require("node:assert/strict");
const test = require("node:test");

let ICAL;
try {
  ICAL = require("ical.js");
} catch (error) {
  if (error.code !== "MODULE_NOT_FOUND") throw error;
}

const calendar = (body) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:id-1\r\n${body}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;

test("iCalendar preserva fuso, dia inteiro e texto escapado", { skip: !ICAL }, async () => {
  const { readCalendarObject } = await import("../supabase/functions/_shared/calendar-ical.mjs");
  const timed = readCalendarObject(ICAL, calendar(
    "DTSTART;TZID=America/Sao_Paulo:20270102T110000\r\nDTEND;TZID=America/Sao_Paulo:20270102T120000\r\nSUMMARY:Reunião\\, com equipe"));
  assert.equal(timed.uid, "id-1");
  assert.equal(timed.summary, "Reunião, com equipe");
  assert.deepEqual(timed.start, { value: "2027-01-02T11:00:00", type: "date-time", timezone: "America/Sao_Paulo" });
  const allDay = readCalendarObject(ICAL, calendar("DTSTART;VALUE=DATE:20270102\r\nDTEND;VALUE=DATE:20270104"));
  assert.deepEqual(allDay.end, { value: "2027-01-04", type: "date", timezone: null });
  const utc = readCalendarObject(ICAL, calendar("DTSTART:20270102T110000Z\r\nDTEND:20270102T120000Z"));
  assert.equal(utc.start.timezone, "UTC");
});

test("recorrências e períodos incompatíveis não são interpretados como eventos simples",
  { skip: !ICAL }, async () => {
    const { readCalendarObject } = await import("../supabase/functions/_shared/calendar-ical.mjs");
    const recurring = calendar("DTSTART:20270102T110000Z\r\nDTEND:20270102T120000Z\r\nRRULE:FREQ=DAILY");
    assert.deepEqual(readCalendarObject(ICAL, recurring), { supported: false, reason: "recurrence" });
    const mixed = calendar("DTSTART;TZID=America/Sao_Paulo:20270102T110000\r\nDTEND:20270102T150000Z");
    assert.equal(readCalendarObject(ICAL, mixed).supported, false);
    assert.throws(() => readCalendarObject(ICAL, calendar("DTSTART:20270102T110000Z\r\nDTSTART:20270103T110000Z\r\nDTEND:20270103T120000Z")), /duplicada/);
    assert.throws(() => readCalendarObject(ICAL, calendar("DTSTART:20270230T110000Z\r\nDTEND:20270301T120000Z")));
  });
