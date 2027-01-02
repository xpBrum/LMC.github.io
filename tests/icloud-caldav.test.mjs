import assert from "node:assert/strict";
import test from "node:test";
import { appleCalendarFetch, appleCalendarUrl, connectICloud } from "../supabase/functions/_shared/icloud-caldav.mjs";

test("CalDAV accepts only HTTPS Apple calendar hosts", () => {
  assert.equal(appleCalendarUrl("https://p12-caldav.icloud.com/calendar/"), "https://p12-caldav.icloud.com/calendar/");
  for (const url of ["http://caldav.icloud.com/", "https://icloud.com.evil.example/",
    "https://evil.icloud.com/", "https://caldav.icloud.com:8443/", "https://user@caldav.icloud.com/"]) {
    assert.throws(() => appleCalendarUrl(url));
  }
});

test("redirects are checked before credentials can leave Apple hosts", async () => {
  const calls = [];
  const fetchApple = appleCalendarFetch(async (url, init) => {
    calls.push({ url, init });
    if (calls.length === 1) return new Response(null, { status: 301, headers: { location: "https://p12-caldav.icloud.com/principal/" } });
    return new Response(null, { status: 200 });
  });
  await fetchApple("https://caldav.icloud.com/", { method: "PROPFIND", headers: { Authorization: "test" } });
  assert.equal(calls.length, 2);
  assert.equal(calls[1].init.redirect, "manual");
  assert.equal(calls[1].init.method, "PROPFIND");

  let requests = 0;
  const unsafe = appleCalendarFetch(async () => {
    requests++;
    return new Response(null, { status: 302, headers: { location: "https://example.com/" } });
  });
  await assert.rejects(unsafe("https://caldav.icloud.com/"), /não autorizado/);
  assert.equal(requests, 1);
});

test("manual discovery redirects remain visible to the CalDAV library", async () => {
  let requests = 0;
  const fetchApple = appleCalendarFetch(async () => {
    requests++;
    return new Response(null, { status: 301, headers: { location: "https://p12-caldav.icloud.com/" } });
  });
  const response = await fetchApple("https://caldav.icloud.com/.well-known/caldav", { redirect: "manual" });
  assert.equal(response.status, 301);
  assert.equal(requests, 1);
});

test("adapter discovers, reads and updates with the provider version", async () => {
  const calendar = { url: "https://p12-caldav.icloud.com/calendar/" };
  const item = { url: `${calendar.url}event.ics`, etag: '"v1"', data: "BEGIN:VCALENDAR" };
  const calls = [];
  class Client {
    constructor(options) { calls.push(options); }
    async login() { calls.push("login"); }
    async fetchCalendars() { return [calendar]; }
    async davRequest(input) {
      calls.push(input);
      return [{ ok: true, status: 200, href: item.url, raw: { multistatus: { response: {} } },
        props: { getetag: item.etag, calendarData: item.data } }];
    }
    async createCalendarObject(input) { calls.push(input); return { ok: true }; }
    async updateCalendarObject(input) { calls.push(input); return { ok: true }; }
  }
  const api = await connectICloud({ username: "test@example.com", password: "example", DAVClient: Client });
  assert.deepEqual(await api.calendars(), [calendar]);
  assert.deepEqual(await api.events(calendar), [item]);
  await api.create(calendar, "event-1.ics", item.data);
  await api.update(item);
  assert.equal(calls[0].serverUrl, "https://caldav.icloud.com");
  assert.equal(calls.at(-1).calendarObject.etag, '"v1"');
  await assert.rejects(api.update({ ...item, etag: "" }), /versão inválida/);
  await assert.rejects(api.create(calendar, "../event.ics", item.data), /inválido/);
});

test("failed writes and stale versions surface errors", async () => {
  class Client {
    async login() {}
    async updateCalendarObject() { return { ok: false, status: 412 }; }
    async createCalendarObject() { return { ok: false, status: 503 }; }
  }
  const api = await connectICloud({ username: "test", password: "test", DAVClient: Client });
  const calendar = { url: "https://p12-caldav.icloud.com/calendar/" };
  await assert.rejects(api.update({ url: `${calendar.url}x.ics`, etag: '"old"', data: "data" }), /alterado/);
  await assert.rejects(api.create(calendar, "x.ics", "data"), /HTTP 503/);
});
