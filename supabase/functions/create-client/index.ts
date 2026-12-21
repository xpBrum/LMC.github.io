import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "https://lmc.app.br",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

async function audit(
  admin: ReturnType<typeof createClient>,
  actorId: string,
  action: string,
  target?: string,
  detail?: unknown,
) {
  const { error } = await admin.from("audit_log").insert({
    actor_id: actorId,
    action,
    target,
    detail,
  });
  if (error) console.error("Could not write audit log.", error);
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
  const authorization = request.headers.get("Authorization");

  if (!projectUrl || !anonKey || !serviceRoleKey) {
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
    .select("role, must_change_password, temp_password_expires_at")
    .eq("id", callerData.user.id)
    .maybeSingle();

  if (profileError) {
    console.error("Could not verify the caller's profile.", profileError);
    return jsonResponse({ error: "Não foi possível verificar seu perfil." }, 500);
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

  if ("action" in body && body.action === "change-password") {
    if (!callerProfile?.must_change_password) {
      return jsonResponse({ error: "A troca de senha inicial não está pendente." }, 403);
    }
    if (callerProfile.temp_password_expires_at
      && new Date(callerProfile.temp_password_expires_at).getTime() < Date.now()) {
      return jsonResponse({ error: "A senha temporária expirou. Solicite uma nova conta ou redefinição." }, 403);
    }
    const password = "password" in body && typeof body.password === "string" ? body.password : "";
    const currentPassword = "currentPassword" in body && typeof body.currentPassword === "string"
      ? body.currentPassword
      : "";
    if (password.length < 12 || password.length > 72) {
      return jsonResponse({ error: "A senha deve ter entre 12 e 72 caracteres." }, 400);
    }
    if (!currentPassword || password === currentPassword || !callerData.user.email) {
      return jsonResponse({ error: "Informe a senha temporária e escolha uma senha diferente." }, 400);
    }
    const verificationClient = createClient(projectUrl, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: verified, error: verifyError } = await verificationClient.auth.signInWithPassword({
      email: callerData.user.email,
      password: currentPassword,
    });
    if (verifyError || verified.user?.id !== callerData.user.id) {
      return jsonResponse({ error: "Não foi possível confirmar a senha temporária." }, 401);
    }
    const { error: signOutError } = await verificationClient.auth.signOut({ scope: "local" });
    if (signOutError) {
      console.error("Could not close the password-verification session.", signOutError);
      return jsonResponse({ error: "Não foi possível confirmar a senha com segurança. Tente novamente." }, 500);
    }
    const { error: passwordError } = await adminClient.auth.admin.updateUserById(callerData.user.id, {
      password,
      user_metadata: { ...callerData.user.user_metadata, lmc_invite: false },
    });
    if (passwordError) {
      console.error("Could not change the initial password.", passwordError);
      return jsonResponse({ error: "Não foi possível alterar a senha inicial." }, 500);
    }
    const { error: updateError } = await adminClient.from("profiles")
      .update({ must_change_password: false, temp_password_expires_at: null })
      .eq("id", callerData.user.id)
      .select("id")
      .single();
    if (updateError) {
      console.error("Could not complete the initial password change.", updateError);
      return jsonResponse({ error: "A senha foi alterada, mas o acesso ainda não foi liberado. Entre novamente e tente outra vez." }, 500);
    }
    return jsonResponse({ success: true });
  }

  if (callerProfile?.role !== "superadmin") {
    return jsonResponse({ error: "Apenas a superadmin pode gerenciar empresas e administradores." }, 403);
  }

  const jwt = authorization.replace(/^Bearer\s+/i, "");
  const claimsPart = jwt.split(".")[1];
  const claims = claimsPart ? JSON.parse(atob(claimsPart.replace(/-/g, "+").replace(/_/g, "/"))) : {};
  if (claims.aal !== "aal2") {
    return jsonResponse({ error: "Confirme o segundo fator MFA para continuar." }, 403);
  }

  if ("action" in body && body.action === "list-management") {
    const { data: tenants, error: tenantError } = await adminClient
      .from("tenants")
      .select("id, name, active")
      .order("name");
    if (tenantError) {
      console.error("Could not list tenants.", tenantError);
      return jsonResponse({ error: "Não foi possível listar as empresas." }, 500);
    }
    const { data: profiles, error: profilesError } = await adminClient
      .from("profiles")
      .select("id, tenant_id, active, must_change_password")
      .eq("role", "admin");
    if (profilesError) {
      console.error("Could not list administrators.", profilesError);
      return jsonResponse({ error: "Não foi possível listar os administradores." }, 500);
    }
    const { data: usersResult, error: usersError } = await adminClient.auth.admin.listUsers({
      page: 1,
      perPage: 1000,
    });
    if (usersError) {
      console.error("Could not list administrator emails.", usersError);
      return jsonResponse({ error: "Não foi possível consultar os e-mails dos administradores." }, 500);
    }
    const emails = new Map((usersResult?.users ?? []).map((user) => [user.id, user.email ?? ""]));
    const tenantNames = new Map((tenants ?? []).map((tenant) => [tenant.id, tenant.name]));
    return jsonResponse({
      tenants: tenants ?? [],
      admins: (profiles ?? []).map((profile) => ({
        id: profile.id,
        email: emails.get(profile.id) ?? "",
        tenantId: profile.tenant_id,
        tenantName: tenantNames.get(profile.tenant_id) ?? "",
        active: profile.active,
        mustChangePassword: profile.must_change_password,
      })),
    });
  }

  if ("action" in body && body.action === "set-tenant-active") {
    const tenantId = "tenantId" in body && typeof body.tenantId === "string" ? body.tenantId : "";
    const active = "active" in body && typeof body.active === "boolean" ? body.active : null;
    if (!tenantId || active === null) {
      return jsonResponse({ error: "Informe a empresa e o novo estado." }, 400);
    }
    const { error: updateError } = await adminClient
      .from("tenants")
      .update({ active })
      .eq("id", tenantId);
    if (updateError) {
      console.error("Could not change tenant status.", updateError);
      return jsonResponse({ error: "Não foi possível alterar o estado da empresa." }, 500);
    }
    await audit(adminClient, callerData.user.id, "set-tenant-active", tenantId, { active });
    return jsonResponse({ success: true });
  }

  if ("action" in body && body.action === "delete-tenant") {
    const tenantId = "tenantId" in body && typeof body.tenantId === "string" ? body.tenantId : "";
    if (!tenantId) return jsonResponse({ error: "Empresa inválida." }, 400);
    const { data: profiles, error: profilesError } = await adminClient
      .from("profiles")
      .select("id")
      .eq("tenant_id", tenantId)
      .eq("role", "admin");
    if (profilesError) {
      console.error("Could not find tenant administrators.", profilesError);
      return jsonResponse({ error: "Não foi possível localizar os acessos da empresa." }, 500);
    }

    for (let round = 0; round < 500; round++) {
      const { data: files, error: storageListError } = await adminClient.storage
        .from("tenant-media")
        .list(tenantId, { limit: 100, sortBy: { column: "name", order: "asc" } });
      if (storageListError) {
        console.error("Could not list tenant media.", storageListError);
        return jsonResponse({ error: "Não foi possível consultar os arquivos da empresa." }, 500);
      }
      if (!files?.length) break;
      const { error: storageError } = await adminClient.storage
        .from("tenant-media")
        .remove(files.map((file) => `${tenantId}/${file.name}`));
      if (storageError) {
        console.error("Could not remove tenant media.", storageError);
        return jsonResponse({ error: "Não foi possível excluir os arquivos da empresa." }, 500);
      }
    }
    const { data: remainingFiles, error: remainingError } = await adminClient.storage
      .from("tenant-media")
      .list(tenantId, { limit: 1 });
    if (remainingError || remainingFiles?.length) {
      console.error("Tenant media could not be completely removed.", remainingError);
      return jsonResponse({ error: "Os arquivos da empresa não puderam ser removidos por completo." }, 500);
    }

    const { error: deleteTenantError } = await adminClient
      .from("tenants")
      .delete()
      .eq("id", tenantId);
    if (deleteTenantError) {
      console.error("Could not permanently delete tenant.", deleteTenantError);
      return jsonResponse({ error: "Não foi possível excluir permanentemente a empresa." }, 500);
    }
    const userDeleteErrors: string[] = [];
    for (const profile of profiles ?? []) {
      const { error: deleteUserError } = await adminClient.auth.admin.deleteUser(profile.id);
      if (deleteUserError) {
        console.error("Could not delete tenant administrator.", profile.id, deleteUserError);
        userDeleteErrors.push(profile.id);
      }
    }
    if (userDeleteErrors.length) {
      return jsonResponse({ error: "A empresa foi excluída, mas uma ou mais contas de administrador não puderam ser removidas." }, 500);
    }
    await audit(adminClient, callerData.user.id, "delete-tenant", tenantId);
    return jsonResponse({ success: true });
  }

  if ("action" in body && body.action === "set-admin-active") {
    const adminId = "adminId" in body && typeof body.adminId === "string" ? body.adminId : "";
    const active = "active" in body && typeof body.active === "boolean" ? body.active : null;
    if (!adminId || active === null) {
      return jsonResponse({ error: "Informe o administrador e o novo estado." }, 400);
    }
    const { error: updateError } = await adminClient
      .from("profiles")
      .update({ active })
      .eq("id", adminId)
      .eq("role", "admin");
    if (updateError) {
      console.error("Could not change administrator status.", updateError);
      return jsonResponse({ error: "Não foi possível alterar o acesso do administrador." }, 500);
    }
    await audit(adminClient, callerData.user.id, "set-admin-active", adminId, { active });
    return jsonResponse({ success: true });
  }

  if ("action" in body && body.action === "delete-admin") {
    const adminId = "adminId" in body && typeof body.adminId === "string" ? body.adminId : "";
    if (!adminId) return jsonResponse({ error: "Administrador inválido." }, 400);
    const { data: profile, error: profileError } = await adminClient
      .from("profiles")
      .select("id")
      .eq("id", adminId)
      .eq("role", "admin")
      .maybeSingle();
    if (profileError) {
      console.error("Could not find administrator.", profileError);
      return jsonResponse({ error: "Não foi possível consultar o administrador." }, 500);
    }
    if (!profile) return jsonResponse({ error: "Administrador não encontrado." }, 404);
    const { error: deleteUserError } = await adminClient.auth.admin.deleteUser(adminId);
    if (deleteUserError) {
      console.error("Could not permanently delete administrator.", deleteUserError);
      return jsonResponse({ error: "Não foi possível excluir o administrador." }, 500);
    }
    await audit(adminClient, callerData.user.id, "delete-admin", adminId);
    return jsonResponse({ success: true });
  }

  const name = "name" in body && typeof body.name === "string" ? body.name.trim() : "";
  const tenantId = "tenantId" in body && typeof body.tenantId === "string" ? body.tenantId : "";
  const email = "email" in body && typeof body.email === "string"
    ? body.email.trim().toLowerCase()
    : "";
  if (tenantId && (!("action" in body) || body.action !== "create-admin")) {
    return jsonResponse({ error: "Atualize a página antes de criar um administrador." }, 400);
  }
  if ((!tenantId && (name.length < 1 || name.length > 120)) || (tenantId && name) || (!tenantId && email)) {
    return jsonResponse({ error: "Informe uma empresa existente ou um nome de empresa válido." }, 400);
  }
  if (tenantId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(tenantId)) {
    return jsonResponse({ error: "Empresa inválida." }, 400);
  }
  if ((tenantId && !email) || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    return jsonResponse({ error: "Informe um e-mail válido." }, 400);
  }

  let tenant: { id: string; name: string };
  if (tenantId) {
    const { data, error } = await adminClient.from("tenants").select("id, name, active").eq("id", tenantId).maybeSingle();
    if (error) {
      console.error("Could not find the tenant.", error);
      return jsonResponse({ error: "Não foi possível consultar a empresa." }, 500);
    }
    if (!data) return jsonResponse({ error: "Empresa não encontrada." }, 404);
    if (!data.active) return jsonResponse({ error: "Não é possível criar acesso para uma empresa desativada." }, 409);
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
    await audit(adminClient, callerData.user.id, "create-tenant", tenant.id, { name: tenant.name });
  }

  if (!email) return jsonResponse({ tenant }, 201);

  const randomBytes = crypto.getRandomValues(new Uint8Array(32));
  const temporaryPassword = btoa(String.fromCharCode(...randomBytes))
    .replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
  const { data: created, error: createError } = await adminClient.auth.admin.createUser({
    email,
    password: temporaryPassword,
    email_confirm: true,
  });
  if (createError || !created.user) {
    console.error("Could not create the administrator.", createError);
    return jsonResponse({ error: "Não foi possível criar o administrador. Verifique se o e-mail já está cadastrado." }, 400);
  }

  const { error: assignmentError } = await adminClient.from("profiles").upsert({
    id: created.user.id,
    role: "admin",
    tenant_id: tenant.id,
    must_change_password: true,
    temp_password_expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    active: true,
  });

  if (assignmentError) {
    const { error: userCleanupError } = await adminClient.auth.admin.deleteUser(created.user.id);
    if (userCleanupError) console.error("Could not remove the unassigned administrator.", userCleanupError);
    console.error("Could not assign the administrator to the tenant.", assignmentError);
    return jsonResponse({ error: userCleanupError
      ? "O acesso não foi configurado e a conta não pôde ser removida. Contate o responsável pelo Supabase."
      : "Não foi possível associar o administrador à empresa." }, 500);
  }

  await audit(adminClient, callerData.user.id, "create-admin", created.user.id, { tenantId: tenant.id, email });
  return jsonResponse({ tenant, temporaryPassword }, 201);
});
