import { appleCalendarUrl } from "./icloud-caldav.mjs";

const corsHeaders = {
  "Access-Control-Allow-Origin": "https://lmc.app.br",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status, headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

export function createICloudHandler({ createClient, connectICloud, DAVClient, env, log = console.error }) {
  return async (request) => {
    if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
    if (request.method !== "POST") return json({ error: "Método não permitido." }, 405);
    const projectUrl = env("SUPABASE_URL");
    const anonKey = env("SUPABASE_ANON_KEY");
    const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY");
    if (!projectUrl || !anonKey || !serviceKey) {
      log("iCloud function environment is incomplete.");
      return json({ error: "A função não está configurada." }, 500);
    }
    const authorization = request.headers.get("Authorization");
    if (!authorization) return json({ error: "Autenticação obrigatória." }, 401);
    const caller = createClient(projectUrl, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: userData, error: userError } = await caller.auth.getUser();
    if (userError || !userData?.user) return json({ error: "Sessão inválida ou expirada." }, 401);
    const admin = createClient(projectUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: profile, error: profileError } = await admin.from("profiles")
      .select("role, active, must_change_password").eq("id", userData.user.id).maybeSingle();
    if (profileError) {
      log("Could not verify iCloud caller profile.");
      return json({ error: "Não foi possível verificar seu perfil." }, 500);
    }
    if (profile?.role !== "superadmin" || profile.active !== true || profile.must_change_password !== false) {
      return json({ error: "Apenas a superadmin ativa pode gerenciar a conexão iCloud." }, 403);
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return json({ error: "Envie um corpo JSON válido." }, 400);
    }
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        typeof body.tenantId !== "string" || !uuid.test(body.tenantId) ||
        !["status", "discover", "connect", "disconnect"].includes(body.action)) {
      return json({ error: "Dados da conexão inválidos." }, 400);
    }
    const { data: tenant, error: tenantError } = await admin.from("tenants")
      .select("id, active").eq("id", body.tenantId).maybeSingle();
    if (tenantError) {
      log("Could not verify iCloud tenant.");
      return json({ error: "Não foi possível verificar a empresa." }, 500);
    }
    if (tenant?.active !== true) return json({ error: "Empresa não encontrada ou inativa." }, 403);

    if (body.action === "status" || body.action === "disconnect") {
      const method = body.action === "status" ? "lmc_icloud_connection_status" : "lmc_icloud_disconnect";
      const { data, error } = await admin.rpc(method, { p_tenant: tenant.id });
      if (error) {
        log("Could not access iCloud connection storage.");
        return json({ error: "Não foi possível consultar ou alterar a conexão." }, 500);
      }
      if (body.action === "disconnect") return json({ success: true });
      if (!Array.isArray(data) || data.length > 1) {
        log("Invalid iCloud connection status.");
        return json({ error: "Não foi possível consultar a conexão." }, 500);
      }
      return json({ connection: data[0] ?? null });
    }

    if (typeof body.account !== "string" || !body.account.trim() || body.account.trim().length > 320 ||
        typeof body.password !== "string" || !body.password.trim() || body.password.length > 512 ||
        (body.action === "connect" && (typeof body.calendarUrl !== "string" || body.calendarUrl.length > 2048))) {
      return json({ error: "Informe a Conta Apple, a senha específica de app e a agenda." }, 400);
    }
    let calendars;
    try {
      const connection = await connectICloud({
        username: body.account.trim(), password: body.password, DAVClient,
      });
      calendars = await connection.calendars();
      if (calendars.length > 100) throw new Error("Too many calendars");
      calendars = calendars.map((calendar, index) => ({
        url: appleCalendarUrl(calendar.url),
        name: typeof calendar.displayName === "string" && calendar.displayName.trim()
          ? calendar.displayName.slice(0, 200) : `Agenda ${index + 1}`,
      }));
    } catch {
      log("iCloud calendar discovery failed.");
      return json({ error: "Não foi possível consultar o iCloud. Confira a conta, a senha específica de app e tente novamente." }, 502);
    }
    if (body.action === "discover") return json({ calendars });

    let selected;
    try {
      selected = appleCalendarUrl(body.calendarUrl);
    } catch {
      return json({ error: "Agenda iCloud inválida." }, 400);
    }
    if (!calendars.some((calendar) => calendar.url === selected)) {
      return json({ error: "A agenda selecionada não pertence à conta informada." }, 400);
    }
    const { error: saveError } = await admin.rpc("lmc_icloud_save_connection", {
      p_tenant: tenant.id, p_account: body.account.trim(), p_password: body.password, p_calendar_url: selected,
    });
    if (saveError) {
      log("Could not save iCloud connection.");
      return json({ error: "Não foi possível salvar a conexão iCloud." }, 500);
    }
    return json({ success: true });
  };
}
