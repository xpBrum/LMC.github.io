import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method !== "POST") {
    return jsonResponse({ error: "Método não permitido." }, 405);
  }

  const projectUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const appUrl = Deno.env.get("APP_URL");
  const authorization = request.headers.get("Authorization");

  if (!projectUrl || !anonKey || !serviceRoleKey || !appUrl) {
    console.error("Supabase function environment is incomplete.");
    return jsonResponse({ error: "A função não está configurada corretamente." }, 500);
  }
  if (!authorization) {
    return jsonResponse({ error: "Autenticação obrigatória." }, 401);
  }

  const callerClient = createClient(projectUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: callerData, error: callerError } = await callerClient.auth.getUser();
  if (callerError || !callerData.user) {
    return jsonResponse({ error: "Sessão inválida ou expirada." }, 401);
  }

  const adminClient = createClient(projectUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: callerProfile, error: profileError } = await adminClient
    .from("profiles")
    .select("role")
    .eq("id", callerData.user.id)
    .maybeSingle();

  if (profileError) {
    console.error("Could not verify the caller's profile.");
    return jsonResponse({ error: "Não foi possível verificar seu perfil." }, 500);
  }
  if (callerProfile?.role !== "superadmin") {
    return jsonResponse({ error: "Apenas a superadmin pode gerenciar empresas e administradores." }, 403);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Envie um corpo JSON válido." }, 400);
  }

  if (!body || typeof body !== "object") {
    return jsonResponse({ error: "Dados do cliente inválidos." }, 400);
  }

  const name = "name" in body && typeof body.name === "string" ? body.name.trim() : "";
  const tenantId = "tenantId" in body && typeof body.tenantId === "string" ? body.tenantId : "";
  const email = "email" in body && typeof body.email === "string"
    ? body.email.trim().toLowerCase()
    : "";
  if ((!tenantId && (name.length < 1 || name.length > 120)) || (tenantId && name)) {
    return jsonResponse({ error: "Informe uma empresa existente ou um nome de empresa válido." }, 400);
  }
  if (tenantId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(tenantId)) {
    return jsonResponse({ error: "Empresa inválida." }, 400);
  }
  if ((tenantId && !email) || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    return jsonResponse({ error: "Informe um e-mail válido." }, 400);
  }

  let tenant: { id: string; name: string };
  const createdTenant = !tenantId;
  if (tenantId) {
    const { data, error } = await adminClient.from("tenants").select("id, name").eq("id", tenantId).maybeSingle();
    if (error) {
      console.error("Could not find the tenant.", error);
      return jsonResponse({ error: "Não foi possível consultar a empresa." }, 500);
    }
    if (!data) return jsonResponse({ error: "Empresa não encontrada." }, 404);
    tenant = data;
  } else {
    const { data, error } = await adminClient.from("tenants").insert({ name }).select("id, name").single();
    if (error) {
      console.error("Could not create the tenant.", error);
      return jsonResponse({ error: "Não foi possível criar a empresa." }, 500);
    }
    tenant = data;
    const { error: dataError } = await adminClient.from("tenant_data").insert({ tenant_id: tenant.id });
    if (dataError) {
      const { error: cleanupError } = await adminClient.from("tenants").delete().eq("id", tenant.id);
      if (cleanupError) console.error("Could not clean up an uninitialized tenant.", cleanupError);
      console.error("Could not initialize tenant data.", dataError);
      return jsonResponse({ error: "Não foi possível inicializar os dados da empresa." }, 500);
    }
  }

  if (!email) return jsonResponse({ tenant }, 201);

  const { data: invitation, error: invitationError } = await adminClient.auth.admin
    .inviteUserByEmail(email, {
      data: { lmc_invite: true },
      redirectTo: appUrl,
    });

  if (invitationError || !invitation.user) {
    if (invitation?.user) {
      const { error: userCleanupError } = await adminClient.auth.admin.deleteUser(invitation.user.id);
      if (userCleanupError) console.error("Could not remove a partially invited user.");
    }
    if (createdTenant) {
      const { error: cleanupError } = await adminClient.from("tenants").delete().eq("id", tenant.id);
      if (cleanupError) console.error("Could not clean up a tenant after invitation failure.", cleanupError);
    }
    console.error("Could not send the administrator invitation.", invitationError);
    return jsonResponse({ error: "Não foi possível enviar o convite. Confira o e-mail e o SMTP." }, 400);
  }

  const { error: assignmentError } = await adminClient.from("profiles").upsert({
    id: invitation.user.id,
    role: "admin",
    tenant_id: tenant.id,
  });

  if (assignmentError) {
    const { error: userCleanupError } = await adminClient.auth.admin.deleteUser(invitation.user.id);
    if (userCleanupError) console.error("Could not remove the invited user after profile assignment failure.");
    if (createdTenant) {
      const { error: tenantCleanupError } = await adminClient.from("tenants").delete().eq("id", tenant.id);
      if (tenantCleanupError) console.error("Could not remove the tenant after profile assignment failure.", tenantCleanupError);
    }
    console.error("Could not assign the invited user to the tenant.");
    return jsonResponse({ error: "O convite não pôde ser associado ao cliente." }, 500);
  }

  return jsonResponse({ tenant }, 201);
});
