const assert = require("node:assert/strict");
const test = require("node:test");

let DAVClient;
try {
  ({ DAVClient } = require("tsdav"));
} catch (error) {
  if (error.code !== "MODULE_NOT_FOUND") throw error;
}

const calendar = { url: "https://p12-caldav.icloud.com/account/calendar/" };
const wrap = (body) => `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${body}</d:multistatus>`;
const entry = (href, properties) => `<d:response>${href === null ? "" : `<d:href>${href}</d:href>`}<d:propstat><d:prop>${properties}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
const goodProps = '<d:getetag>"v1"</d:getetag><c:calendar-data><![CDATA[BEGIN:VCALENDAR\r\nEND:VCALENDAR]]></c:calendar-data>';
const xmlResponse = (body) => new Response(body, { status: 207, headers: { "content-type": "application/xml" } });

async function api(fetchImpl) {
  const { connectICloud } = await import("../supabase/functions/_shared/icloud-caldav.mjs");
  class Client extends DAVClient { async login() {} }
  return connectICloud({ username: "test@example.com", password: "example", DAVClient: Client, fetchImpl });
}

test("cliente CalDAV real interpreta consulta e utiliza condições de gravação",
  { skip: !DAVClient }, async () => {
    const calls = [];
    const client = await api(async (url, init) => {
      calls.push({ url, init });
      if (init.method === "REPORT") return xmlResponse(wrap(entry("/account/calendar/one.ics", goodProps)));
      return new Response(null, { status: 201 });
    });
    const events = await client.events(calendar);
    assert.equal(events.length, 1);
    assert.equal(events[0].url, `${calendar.url}one.ics`);
    assert.equal(events[0].etag, '"v1"');
    assert.match(events[0].data, /BEGIN:VCALENDAR/);
    await client.create(calendar, "two.ics", "BEGIN:VCALENDAR");
    await client.update(events[0]);
    assert.equal(new Headers(calls[1].init.headers).get("If-None-Match"), "*");
    assert.equal(new Headers(calls[2].init.headers).get("If-Match"), '"v1"');
  });

test("agenda inexistente ou resposta parcial nunca é interpretada como agenda vazia",
  { skip: !DAVClient }, async () => {
    const responses = [
      () => new Response(null, { status: 404 }),
      () => xmlResponse(wrap('<d:response><d:href>/account/calendar/</d:href><d:status>HTTP/1.1 404 Not Found</d:status></d:response>')),
      () => xmlResponse(wrap(entry("/account/calendar/one.ics", "<d:getetag>v1</d:getetag>"))),
      () => xmlResponse(wrap(entry(null, goodProps))),
      () => xmlResponse(wrap(entry("/account/other/one.ics", goodProps))),
      () => xmlResponse(wrap(entry("/account/calendar/one.ics", goodProps) + entry("/account/calendar/one.ics", goodProps))),
    ];
    for (const response of responses) {
      const client = await api(async () => response());
      await assert.rejects(client.events(calendar));
    }
    const empty = await api(async () => xmlResponse(wrap("")));
    assert.deepEqual(await empty.events(calendar), []);
  });
