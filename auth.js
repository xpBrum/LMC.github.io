(() => {
  const gate = document.getElementById("lmc-auth-gate");
  const bar = document.getElementById("lmc-auth-bar");
  const escapeHtml = (value) =>
    String(value ?? "").replace(/[&<>"']/g, (char) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    })[char]);

  let client;
  let app;
  let session;
  let profile;
  let tenantId;
  let tenantDataVersion = 0;
  let tenantName;
  let tenantList = [];
  let loadingSession;
  let tenantLoadSequence = 0;
  let recoveryPending = false;
  let mediaPaths = new Set();
  let mediaPathsByUrl = new Map();
  let saveQueue = Promise.resolve();
  let saveFailure;
  let settingsMessage = "";

  function showGate(message = "", isError = false, content = "", showIntro = true) {
    document.body.classList.remove("lmc-authenticated");
    gate.innerHTML = `<section class="lmc-auth-card">
      <img class="lmc-auth-logo" src="lmc-marca.svg" alt="LMC">
      ${showIntro ? `<div class="eyebrow">Central de gestão</div>
      <h1>Acesso à LMC</h1>
      <p class="muted">Entre com o e-mail e a senha da sua conta.</p>` : ""}
      ${message ? `<p class="lmc-auth-message ${isError ? "error" : ""}" role="status">${escapeHtml(message)}</p>` : ""}
      ${content}
    </section>`;
    bar.innerHTML = "";
  }

  function showAccountError(message) {
    showGate(message, true, `<button id="lmc-retry-login" type="button">Sair desta sessão e entrar novamente</button>`);
    document.getElementById("lmc-retry-login").addEventListener("click", () => signOut(true));
  }

  function loginForm() {
    showGate("", false, `<form id="lmc-login">
      <label for="lmc-email">E-mail</label>
      <input id="lmc-email" name="email" type="email" autocomplete="username" required>
      <label for="lmc-password">Senha</label>
      <input id="lmc-password" name="password" type="password" autocomplete="current-password" required>
      <button class="primary" type="submit">Enviar</button>
    </form>`, false);
    document.getElementById("lmc-login").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const button = form.querySelector("button");
      button.disabled = true;
      try {
        const { data, error } = await client.auth.signInWithPassword({
          email: form.elements.namedItem("email").value.trim(),
          password: form.elements.namedItem("password").value,
        });
        if (error) throw error;
        await activateSession(data.session);
      } catch (error) {
        loginFormWithError(error.message);
      }
    });
  }

  function loginFormWithError(message) {
    loginForm();
    const status = gate.querySelector(".lmc-auth-card");
    const alert = document.createElement("p");
    alert.className = "lmc-auth-message error";
    alert.setAttribute("role", "alert");
    alert.textContent = message;
    status.insertBefore(alert, status.querySelector("form"));
  }

  async function invokeAccessFunction(body) {
    const { data, error } = await client.functions.invoke("create-client", { body });
    if (error) {
      let message = error.message;
      if (error.context instanceof Response) {
        const details = await error.context.json();
        if (details?.error) message = details.error;
      }
      throw new Error(message);
    }
    if (data?.error) throw new Error(data.error);
    return data;
  }

  function passwordForm(message = "Defina uma senha pessoal para concluir o acesso.", mandatory = false) {
    showGate(message, false, `<form id="lmc-set-password">
      ${mandatory ? `<label for="lmc-current-password">Senha temporária</label>
      <input id="lmc-current-password" name="currentPassword" type="password" autocomplete="current-password" required>` : ""}
      <label for="lmc-new-password">Nova senha (de 12 a 72 caracteres)</label>
      <input id="lmc-new-password" name="password" type="password" autocomplete="new-password" minlength="12" maxlength="72" required>
      <label for="lmc-confirm-password">Confirme a nova senha</label>
      <input id="lmc-confirm-password" name="confirmation" type="password" autocomplete="new-password" minlength="12" maxlength="72" required>
      <button class="primary" type="submit">Salvar senha</button>
    </form>`);
    document.getElementById("lmc-set-password").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const currentPassword = mandatory ? form.elements.namedItem("currentPassword").value : "";
      const password = form.elements.namedItem("password").value;
      const confirmation = form.elements.namedItem("confirmation").value;
      if (password !== confirmation) {
        passwordForm("As senhas não coincidem.", mandatory);
        return;
      }
      if (password.length < 12 || password.length > 72) {
        passwordForm("Use uma senha de 12 a 72 caracteres.", mandatory);
        return;
      }
      if (mandatory && currentPassword === password) {
        passwordForm("Escolha uma senha diferente da senha temporária.", true);
        return;
      }
      const button = form.querySelector("button");
      button.disabled = true;
      try {
        if (mandatory) {
          await invokeAccessFunction({ action: "change-password", currentPassword, password });
        } else {
          const { error } = await client.auth.updateUser({
            password,
            data: { lmc_invite: false },
          });
          if (error) throw error;
        }
        recoveryPending = false;
        const { data, error: sessionError } = await client.auth.getSession();
        if (sessionError) throw sessionError;
        await activateSession(data.session);
      } catch (error) {
        passwordForm(`Não foi possível salvar a senha: ${error.message}`, mandatory);
      }
    });
  }

  function adminConsole() {
    const options = tenantList.filter((tenant) => tenant.active !== false).map((tenant) =>
      `<option value="${escapeHtml(tenant.id)}">${escapeHtml(tenant.name)}</option>`
    ).join("");
    showGate("", false, `<div class="lmc-admin-console">
      <h2>Clientes</h2>
      <form id="lmc-select-tenant">
        <label for="lmc-tenant">Selecionar cliente</label>
        <select id="lmc-tenant" name="tenant" required>
          <option value="">Escolha um cliente</option>${options}
        </select>
        <button class="primary" type="submit" ${tenantList.length ? "" : "disabled"}>Abrir acesso</button>
      </form>
      <hr>
      <h2>Criar empresa</h2>
      <form id="lmc-create-tenant">
        <label for="lmc-tenant-name">Nome da empresa</label>
        <input id="lmc-tenant-name" name="name" maxlength="120" required>
        <button class="primary" type="submit">Criar empresa</button>
      </form>
      <button id="lmc-logout" type="button">Sair</button>
    </div>`);

    document.getElementById("lmc-select-tenant").addEventListener("submit", async (event) => {
      event.preventDefault();
      const id = event.currentTarget.elements.namedItem("tenant").value;
      const selected = tenantList.find((tenant) => tenant.id === id);
      if (!selected) return;
      await openTenant(selected);
    });

    document.getElementById("lmc-create-tenant").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const button = form.querySelector("button");
      button.disabled = true;
      const name = form.elements.namedItem("name").value.trim();
      showGate("Criando empresa…");
      try {
        const data = await invokeAccessFunction({ name });
        const { data: refreshed, error: tenantsError } = await client
          .from("tenants")
          .select("id, name, active")
          .order("name");
        if (tenantsError) throw tenantsError;
        tenantList = refreshed;
        const created = tenantList.find((tenant) => tenant.id === data.tenant.id);
        if (!created) throw new Error("O cliente foi criado, mas não apareceu na lista.");
        await openTenant(created);
      } catch (error) {
        adminConsoleWithError(error.message);
      }
    });

    document.getElementById("lmc-logout").addEventListener("click", () => signOut());
  }

  function adminConsoleWithError(message) {
    adminConsole();
    const alert = document.createElement("p");
    alert.className = "lmc-auth-message error";
    alert.setAttribute("role", "alert");
    alert.textContent = message;
    gate.querySelector(".lmc-auth-card").insertBefore(alert, gate.querySelector(".lmc-admin-console"));
  }

  async function activateSession(nextSession) {
    if (!nextSession) {
      loginForm();
      return;
    }
    if (loadingSession) return loadingSession;
    session = nextSession;
    loadingSession = (async () => {
      try {
        const { data, error } = await client
          .from("profiles")
          .select("role, tenant_id, home_tenant_id, must_change_password, active")
          .eq("id", session.user.id)
          .maybeSingle();
        if (error) throw error;
        if (!data) throw new Error("Perfil não encontrado ou sem permissão de acesso.");
        profile = data;
        if (profile.must_change_password) {
          passwordForm("Troque sua senha temporária para acessar a plataforma.", true);
          return;
        }
        if (profile.role === "admin" && !profile.active) {
          showAccountError("Seu acesso de administrador está desativado. Solicite a reativação à superadmin.");
          return;
        }
        if (profile.role === "pending") {
          showAccountError("Sua conta foi criada, mas ainda não recebeu um perfil. Solicite a ativação à superadmin.");
          return;
        }
        if (profile.role === "superadmin") {
          const { data: tenants, error: tenantError } = await client
            .from("tenants")
            .select("id, name, active")
            .order("name");
          if (tenantError) throw tenantError;
          tenantList = tenants;
          if (!profile.home_tenant_id) {
            adminConsole();
            return;
          }
          const home = tenantList.find((tenant) => tenant.id === profile.home_tenant_id);
          if (!home) throw new Error("O espaço principal não foi encontrado.");
          await openTenant(home);
          return;
        }
        if (profile.role !== "admin" || !profile.tenant_id) {
          throw new Error("O perfil de acesso não está configurado corretamente.");
        }
        const { data: tenant, error: tenantError } = await client
          .from("tenants")
          .select("id, name, active")
          .eq("id", profile.tenant_id)
          .maybeSingle();
        if (tenantError) throw tenantError;
        if (!tenant) throw new Error("Empresa não encontrada ou sem permissão de acesso.");
        if (!tenant.active) throw new Error("Esta empresa está desativada. Solicite a reativação à superadmin.");
        await openTenant(tenant);
      } catch (error) {
        showAccountError(`Não foi possível carregar sua conta: ${error.message}`);
      }
    })();
    try {
      await loadingSession;
    } finally {
      loadingSession = undefined;
    }
  }

  async function openTenant(tenant) {
    const loadSequence = ++tenantLoadSequence;
    if (tenant.active === false) {
      showAccountError("Esta empresa está desativada. Solicite a reativação à superadmin.");
      return;
    }
    if (tenantId && tenantId !== tenant.id) {
      showGate("Salvando alterações antes de trocar de empresa…");
      await saveQueue;
      if (saveFailure) {
        document.body.classList.add("lmc-authenticated");
        renderAuthBar();
        app.render();
        alert(`A troca de empresa foi cancelada porque as alterações não foram salvas: ${saveFailure.message}`);
        return;
      }
    }
    if (loadSequence !== tenantLoadSequence) return;
    showGate("Carregando o espaço de trabalho…");
    let data;
    let files;
    try {
      const result = await client
        .from("tenant_data")
        .select("data, version")
        .eq("tenant_id", tenant.id)
        .single();
      if (result.error) throw result.error;
      data = result.data;
      tenantDataVersion = Number(result.data?.version ?? 0);
      if (!data?.data || typeof data.data !== "object") {
        throw new Error("Os dados desta empresa não estão inicializados.");
      }
      files = await hydrateFiles(data.data, tenant.id);
    } catch (error) {
      if (loadSequence !== tenantLoadSequence) return;
      const message = `Não foi possível abrir a empresa: ${error.message}`;
      if (!tenantId) {
        showAccountError(message);
        return;
      }
      document.body.classList.add("lmc-authenticated");
      renderAuthBar();
      app.render();
      alert(message);
      return;
    }
    if (loadSequence !== tenantLoadSequence) return;
    tenantId = tenant.id;
    tenantName = tenant.name;
    mediaPaths = files.paths;
    mediaPathsByUrl = files.pathsByUrl;
    app.setData(data.data);
    document.body.classList.add("lmc-authenticated");
    renderAuthBar();
    app.render();
    window.LMCNotifications.start(client, session.user.id);
  }

  function switchTenant(id) {
    const selected = tenantList.find((tenant) => tenant.id === id);
    if (!selected || selected.id === tenantId) {
      const switcher = document.getElementById("lmc-switch-tenant");
      if (switcher) switcher.value = tenantId;
      return;
    }
    if (!selected.active) {
      alert("Esta empresa está desativada.");
      const switcher = document.getElementById("lmc-switch-tenant");
      if (switcher) switcher.value = tenantId;
      return;
    }
    if (document.querySelector("dialog[open]")) {
      alert("Salve ou feche o formulário aberto antes de trocar de empresa.");
      const switcher = document.getElementById("lmc-switch-tenant");
      if (switcher) switcher.value = tenantId;
      return;
    }
    if (!confirm(`Você está saindo de "${tenantName}" e entrando em "${selected.name}". Deseja continuar?`)) {
      const switcher = document.getElementById("lmc-switch-tenant");
      if (switcher) switcher.value = tenantId;
      return;
    }
    openTenant(selected);
  }

  async function hydrateFiles(state, selectedTenantId) {
    const paths = new Set();
    const pathsByUrl = new Map();
    if (state.clinic?.logo && state.clinic.logo.startsWith("storage://")) {
      const path = state.clinic.logo.slice("storage://".length);
      if (!path.startsWith(`${selectedTenantId}/`)) throw new Error("Arquivo associado a outra empresa.");
      const { data, error } = await client.storage
        .from("tenant-media")
        .createSignedUrl(path, 900);
      if (error) throw error;
      paths.add(path);
      pathsByUrl.set(data.signedUrl, path);
      state.clinic.logo = data.signedUrl;
    }
    for (const collection of ["media", "docs"]) {
      if (!Array.isArray(state[collection])) {
        throw new Error(`Formato de dados inválido (${collection}).`);
      }
      for (const item of state[collection]) {
        if (typeof item.data !== "string" || !item.data.startsWith("storage://")) continue;
        const path = item.data.slice("storage://".length);
        if (!path.startsWith(`${selectedTenantId}/`)) throw new Error("Arquivo associado a outro cliente.");
        const { data, error } = await client.storage
          .from("tenant-media")
          .createSignedUrl(path, 900);
        if (error) throw error;
        paths.add(path);
        pathsByUrl.set(data.signedUrl, path);
        item.data = data.signedUrl;
      }
    }
    return { paths, pathsByUrl };
  }

  function renderAuthBar() {
    const superadmin = profile.role === "superadmin";
    const avatar = document.getElementById("lmc-company-avatar");
    if (avatar) {
      const logo = app?.getData?.()?.clinic?.logo || "";
      avatar.innerHTML = logo
        ? `<img src="${escapeHtml(logo)}" alt="Foto da empresa ${escapeHtml(tenantName)}">`
        : "";
      avatar.hidden = !logo;
    }
    let companyTab = document.getElementById("lmc-companies-tab");
    if (superadmin && !companyTab) {
      companyTab = document.createElement("button");
      companyTab.id = "lmc-companies-tab";
      companyTab.type = "button";
      companyTab.textContent = "⇄   Trocar empresa";
      companyTab.addEventListener("click", app.openCompanies);
      document.getElementById("nav").append(companyTab);
    } else if (!superadmin && companyTab) {
      companyTab.remove();
    }
    const tenantOptions = superadmin
      ? `<select id="lmc-switch-tenant" aria-label="Trocar empresa">${tenantList.map((item) =>
        `<option value="${escapeHtml(item.id)}" ${item.id === tenantId ? "selected" : ""} ${item.active === false ? "disabled" : ""}>${escapeHtml(item.name)}${item.active === false ? " (desativada)" : ""}</option>`
      ).join("")}</select>`
      : "";
    bar.innerHTML = `<div class="lmc-auth-bar">
      <span><b>${superadmin ? "Superadmin" : "Administrador"}</b> · ${escapeHtml(tenantName)}</span>
      ${tenantOptions}
      <button id="lmc-change-password" type="button">Alterar senha</button>
      ${superadmin ? '<button id="lmc-settings" type="button">Gerenciar acessos</button>' : ""}
      <button id="lmc-logout" type="button">Sair</button>
    </div>`;
    const switcher = document.getElementById("lmc-switch-tenant");
    if (switcher) {
      switcher.addEventListener("change", () => {
        switchTenant(switcher.value);
      });
    }
    document.getElementById("lmc-change-password").addEventListener("click", () => passwordForm());
    document.getElementById("lmc-settings")?.addEventListener("click", app.openSettings);
    document.getElementById("lmc-logout").addEventListener("click", () => signOut());
  }

  function renderCompanies() {
    const view = document.getElementById("view");
    if (profile.role !== "superadmin") {
      view.textContent = "A troca de empresa está disponível apenas para a superadmin.";
      return;
    }
    view.innerHTML = `<h2>Trocar empresa</h2>
      <p class="muted">Empresa atual: <b>${escapeHtml(tenantName)}</b>. Cada empresa possui agenda, clientes e demais dados separados.</p>
      <div class="grid">${tenantList.map((tenant) => `<div class="panel">
        <h3>${escapeHtml(tenant.name)}</h3>
        ${tenant.active === false ? "<p class=\"muted\">Empresa desativada</p>" : ""}
        ${tenant.id === tenantId ? '<p>Empresa atual</p>' :
          tenant.active === false ? "" :
          `<button type="button" class="primary" data-tenant-id="${escapeHtml(tenant.id)}">Acessar empresa</button>`}
      </div>`).join("")}</div>`;
    view.querySelectorAll("[data-tenant-id]").forEach((button) => {
      button.addEventListener("click", () => switchTenant(button.dataset.tenantId));
    });
  }

  function renderSettings() {
    const view = document.getElementById("view");
    const section = document.createElement("section");
    section.className = "panel";
    section.innerHTML = `<h2>Clientes e acessos</h2>
      <p>Clientes são compartilhados entre os administradores desta empresa e não possuem login.</p>
      <button id="lmc-add-customer" type="button">Cadastrar cliente nesta empresa</button>
      ${profile.role === "superadmin" ? `<h3>Empresas</h3>
        <p>Para alterar a logo da empresa atual, abra as informações da empresa.</p>
        <button id="lmc-company-logo" type="button">Alterar logo da empresa atual</button>
        <form id="lmc-create-company">
          <label for="lmc-company-name">Nome da empresa</label>
          <input id="lmc-company-name" name="name" maxlength="120" required>
          <button class="primary" type="submit">Criar empresa</button>
        </form>
        <h3>Criar acesso de administrador</h3>
        <form id="lmc-create-admin">
          <label for="lmc-company">Empresa</label>
          <select id="lmc-company" name="tenantId" required>${tenantList.filter((tenant) => tenant.active !== false).map((tenant) =>
            `<option value="${escapeHtml(tenant.id)}" ${tenant.id === tenantId ? "selected" : ""}>${escapeHtml(tenant.name)}</option>`
          ).join("")}</select>
          <label for="lmc-admin-email">E-mail do administrador</label>
          <input id="lmc-admin-email" name="email" type="email" required>
          <button class="primary" type="submit">Criar acesso</button>
          <p class="muted">Uma senha temporária será exibida uma única vez. Entregue-a por um canal seguro.</p>
        </form>
        <h3>Empresas e administradores</h3>
        <p class="muted">Desativar mantém todos os dados e acessos associados. Excluir permanentemente remove dados e contas.</p>
        <div id="lmc-management-list">Carregando…</div>
        <p id="lmc-settings-message" role="status">${escapeHtml(settingsMessage)}</p>` : ""}`;
    view.prepend(section);
    section.querySelector("#lmc-add-customer").addEventListener("click", app.addCustomer);
    if (profile.role !== "superadmin") return;
    section.querySelector("#lmc-company-logo").addEventListener("click", app.openCompanyInfo);
    for (const id of ["lmc-create-company", "lmc-create-admin"]) {
      section.querySelector(`#${id}`).addEventListener("submit", async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const button = form.querySelector("button");
        button.disabled = true;
        const status = section.querySelector("#lmc-settings-message");
        status.textContent = "Processando…";
        const body = Object.fromEntries(new FormData(form));
        if (id === "lmc-create-admin") body.action = "create-admin";
        try {
          const data = await invokeAccessFunction(body);
          if (id === "lmc-create-company") {
            const { data: tenants, error: tenantsError } = await client.from("tenants").select("id, name, active").order("name");
            if (tenantsError) {
              throw new Error(`Empresa criada, mas a lista não foi atualizada: ${tenantsError.message}`);
            }
            tenantList = tenants;
            renderAuthBar();
            settingsMessage = "Empresa criada. Selecione-a para criar o acesso de um administrador.";
            app.render();
          } else {
            form.reset();
            if (typeof data?.temporaryPassword !== "string" || !data.temporaryPassword) {
              throw new Error("A conta pode ter sido criada, mas a senha temporária não foi recebida. Verifique o acesso antes de tentar novamente.");
            }
            settingsMessage = "Acesso criado.";
            status.textContent = `Acesso criado. Senha temporária (copie agora; não será exibida novamente): ${data.temporaryPassword}`;
          }
        } catch (error) {
          settingsMessage = `Não foi possível concluir: ${error.message}${id === "lmc-create-admin"
            ? " A conta pode ter sido criada sem que a senha chegasse. Verifique no Supabase antes de tentar novamente."
            : ""}`;
          status.textContent = settingsMessage;
        } finally {
          button.disabled = false;
        }
      });
    }
    if (profile.role === "superadmin") loadManagementSettings(section);
  }

  async function refreshTenantList() {
    const { data, error } = await client
      .from("tenants")
      .select("id, name, active")
      .order("name");
    if (error) throw error;
    tenantList = data ?? [];
  }

  async function loadManagementSettings(section) {
    const container = section.querySelector("#lmc-management-list");
    const status = section.querySelector("#lmc-settings-message");
    if (!container) return;
    try {
      const data = await invokeAccessFunction({ action: "list-management" });
      await refreshTenantList();
      renderAuthBar();
      container.innerHTML = (data.tenants ?? []).map((tenant) => {
        const admins = (data.admins ?? []).filter((admin) => admin.tenantId === tenant.id);
        return `<div class="panel">
          <h4>${escapeHtml(tenant.name)} — ${tenant.active ? "Ativa" : "Desativada"}</h4>
          <div class="row">
            <button type="button" data-action="set-tenant-active" data-tenant-id="${escapeHtml(tenant.id)}" data-active="${tenant.active ? "false" : "true"}">
              ${tenant.active ? "Desativar empresa" : "Ativar empresa"}
            </button>
            <button type="button" class="danger" data-action="delete-tenant" data-tenant-id="${escapeHtml(tenant.id)}">Excluir empresa permanentemente</button>
          </div>
          ${admins.length ? admins.map((admin) => `<div class="row" style="margin-top:12px">
            <span>${escapeHtml(admin.email || "E-mail não disponível")} — ${admin.active ? "Ativo" : "Desativado"}</span>
            <button type="button" data-action="set-admin-active" data-admin-id="${escapeHtml(admin.id)}" data-active="${admin.active ? "false" : "true"}">
              ${admin.active ? "Desativar administrador" : "Ativar administrador"}
            </button>
            <button type="button" class="danger" data-action="delete-admin" data-admin-id="${escapeHtml(admin.id)}">Excluir administrador</button>
          </div>`).join("") : '<p class="muted">Nenhum administrador cadastrado.</p>'}
        </div>`;
      }).join("") || '<p class="muted">Nenhuma empresa cadastrada.</p>';

      container.querySelectorAll("[data-action]").forEach((button) => {
        button.addEventListener("click", async () => {
          const action = button.dataset.action;
          const isDelete = action === "delete-tenant" || action === "delete-admin";
          if (isDelete) {
            if (action === "delete-tenant") {
              const tenantPanel = button.closest(".panel");
              const tenantName = tenantPanel?.querySelector("h4")?.textContent?.split(" — ")[0]?.trim();
              if (!tenantName || prompt(`Digite "${tenantName}" para confirmar a exclusão permanente da empresa:`) !== tenantName) return;
            } else {
              const adminRow = button.closest(".row");
              const adminEmail = adminRow?.querySelector("span")?.textContent?.split(" — ")[0]?.trim();
              if (!adminEmail || prompt(`Digite "${adminEmail}" para confirmar a exclusão permanente do administrador:`) !== adminEmail) return;
            }
          }
          button.disabled = true;
          status.textContent = "Processando…";
          try {
            const body = { action };
            if (button.dataset.tenantId) body.tenantId = button.dataset.tenantId;
            if (button.dataset.adminId) body.adminId = button.dataset.adminId;
            if (button.dataset.active !== undefined) body.active = button.dataset.active === "true";
            await invokeAccessFunction(body);
            await refreshTenantList();
            settingsMessage = isDelete ? "Exclusão concluída." : "Estado atualizado.";
            status.textContent = settingsMessage;
            renderAuthBar();
            app.render();
          } catch (error) {
            settingsMessage = `Não foi possível concluir: ${error.message}`;
            status.textContent = settingsMessage;
            button.disabled = false;
          }
        });
      });
    } catch (error) {
      container.textContent = `Não foi possível carregar empresas e administradores: ${error.message}`;
    }
  }

  async function signOut(localOnly = false) {
    try {
      const { error } = await client.auth.signOut(localOnly ? { scope: "local" } : undefined);
      if (error) throw error;
    } catch (error) {
      alert(`Não foi possível encerrar a sessão: ${error.message}`);
      return;
    }
    session = undefined;
    profile = undefined;
    tenantId = undefined;
    tenantName = undefined;
    settingsMessage = "";
    window.LMCNotifications.stop();
    document.getElementById("lmc-companies-tab")?.remove();
    mediaPaths.clear();
    mediaPathsByUrl.clear();
    document.getElementById("view").replaceChildren();
    document.getElementById("modal").replaceChildren();
    const dialog = document.getElementById("dlg");
    if (dialog?.open) dialog.close();
    loginForm();
  }

  async function saveState(state) {
    if (!session || !tenantId) {
      alert("Entre em uma conta e selecione um cliente antes de salvar.");
      return;
    }
    const targetTenantId = tenantId;
    const snapshot = JSON.parse(JSON.stringify(state));
    saveQueue = saveQueue.then(async () => {
      const priorPaths = new Set(mediaPaths);
      const priorPathsByUrl = new Map(mediaPathsByUrl);
      const oldPaths = priorPaths;
      const newPaths = new Set();
      const uploadedPaths = [];
      let dataSaved = false;
      try {
        if (snapshot.clinic?.logo) {
          const logo = snapshot.clinic.logo;
          if (logo.startsWith("storage://")) {
            const path = logo.slice("storage://".length);
            if (!path.startsWith(`${targetTenantId}/`)) throw new Error("Arquivo associado a outra empresa.");
            newPaths.add(path);
          } else {
            const knownPath = priorPathsByUrl.get(logo);
            if (knownPath) {
              newPaths.add(knownPath);
              snapshot.clinic.logo = `storage://${knownPath}`;
            } else {
              const match = logo.match(/^data:([^;,]+);base64,([\s\S]+)$/);
              if (match) {
                if (match[2].length > 14000000) throw new Error("A logo deve ter no máximo 10 MB.");
                const bytes = Uint8Array.from(atob(match[2]), (char) => char.charCodeAt(0));
                if (bytes.byteLength > 10485760) throw new Error("A logo deve ter no máximo 10 MB.");
                const path = `${targetTenantId}/${crypto.randomUUID()}`;
                const { error: uploadError } = await client.storage
                  .from("tenant-media")
                  .upload(path, new Blob([bytes], { type: match[1] }), {
                    contentType: match[1],
                    upsert: false,
                  });
                if (uploadError) throw uploadError;
                uploadedPaths.push(path);
                newPaths.add(path);
                snapshot.clinic.logo = `storage://${path}`;
              }
            }
          }
        }
        for (const collection of ["media", "docs"]) {
          for (const item of snapshot[collection] || []) {
            if (typeof item.data !== "string") continue;
            if (item.data.startsWith("storage://")) {
              const path = item.data.slice("storage://".length);
              if (!path.startsWith(`${targetTenantId}/`)) throw new Error("Arquivo associado a outro cliente.");
              newPaths.add(path);
              continue;
            }
            const knownPath = priorPathsByUrl.get(item.data);
            if (knownPath) {
              newPaths.add(knownPath);
              item.data = `storage://${knownPath}`;
              continue;
            }
            const match = item.data.match(/^data:([^;,]+);base64,([\s\S]+)$/);
            if (!match) continue;
            if (match[2].length > 14000000) {
              throw new Error("Cada arquivo deve ter no máximo 10 MB.");
            }
            const bytes = Uint8Array.from(atob(match[2]), (char) => char.charCodeAt(0));
            if (bytes.byteLength > 10485760) {
              throw new Error("Cada arquivo deve ter no máximo 10 MB.");
            }
            const path = `${targetTenantId}/${crypto.randomUUID()}`;
            const { error: uploadError } = await client.storage
              .from("tenant-media")
              .upload(path, new Blob([bytes], { type: match[1] }), {
                contentType: match[1],
                upsert: false,
              });
            if (uploadError) throw uploadError;
            uploadedPaths.push(path);
            newPaths.add(path);
            item.data = `storage://${path}`;
          }
        }

        const { data: savedRows, error } = await client.from("tenant_data")
          .update({ data: snapshot })
          .eq("tenant_id", targetTenantId)
          .eq("version", tenantDataVersion)
          .select("version");
        if (error) throw error;
        if (!savedRows?.length) throw new Error("Outra pessoa alterou os dados. Recarregue antes de salvar novamente.");
        tenantDataVersion = savedRows[0].version;
        dataSaved = true;
        window.LMCNotifications.refresh();

        const removedPaths = [...oldPaths].filter((path) => !newPaths.has(path));
        if (removedPaths.length) {
          const { error: removeError } = await client.storage
            .from("tenant-media")
            .remove(removedPaths);
          if (removeError) throw removeError;
        }

        const newPathsByUrl = new Map();
        if (snapshot.clinic?.logo?.startsWith("storage://")) {
          const path = snapshot.clinic.logo.slice("storage://".length);
          const { data: signed, error: signError } = await client.storage
            .from("tenant-media")
            .createSignedUrl(path, 900);
          if (signError) throw signError;
          state.clinic.logo = signed.signedUrl;
          newPathsByUrl.set(signed.signedUrl, path);
        }
        for (const collection of ["media", "docs"]) {
          for (let index = 0; index < (state[collection] || []).length; index += 1) {
            const item = state[collection][index];
            const storageRef = snapshot[collection]?.[index]?.data;
            if (typeof storageRef !== "string" || !storageRef.startsWith("storage://")) continue;
            const path = storageRef.slice("storage://".length);
            const { data: signed, error: signError } = await client.storage
              .from("tenant-media")
              .createSignedUrl(path, 900);
            if (signError) throw signError;
            item.data = signed.signedUrl;
            newPathsByUrl.set(signed.signedUrl, path);
          }
        }
        if (targetTenantId === tenantId) {
          mediaPaths = newPaths;
          mediaPathsByUrl = newPathsByUrl;
        }
        saveFailure = undefined;
        renderAuthBar();
        app.render();
      } catch (error) {
        saveFailure = error;
        if (uploadedPaths.length && !dataSaved) {
          const { error: cleanupError } = await client.storage
            .from("tenant-media")
            .remove(uploadedPaths);
          if (cleanupError) {
            console.error("Não foi possível limpar arquivos de mídia não salvos.", cleanupError);
          }
        }
        alert(`Não foi possível salvar no servidor: ${error.message}`);
      }
    });
    await saveQueue;
  }

  async function initialize(appApi) {
    app = appApi;
    const config = window.LMC_SUPABASE_CONFIG;
    if (!config?.url || !config?.anonKey || !window.supabase?.createClient) {
      showGate("Configure o Supabase antes de entrar. Consulte supabase-config.example.js e SETUP.md.", true);
      return;
    }

    client = window.supabase.createClient(config.url, config.anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        flowType: "pkce",
      },
    });
    client.auth.onAuthStateChange((event, nextSession) => {
      if (event === "PASSWORD_RECOVERY" && nextSession) {
        session = nextSession;
        recoveryPending = true;
        passwordForm();
      }
    });

    try {
      const { data, error } = await client.auth.getSession();
      if (error) throw error;
      if (data.session) {
        session = data.session;
        if (recoveryPending || data.session.user.user_metadata?.lmc_invite === true) {
          passwordForm();
        } else {
          await activateSession(data.session);
        }
      } else {
        loginForm();
      }
    } catch (error) {
      showAccountError(`Não foi possível iniciar a autenticação: ${error.message}`);
    }
  }

  window.LMCAuth = {
    start: initialize,
    save: saveState,
    renderSettings,
    renderCompanies,
    isSuperadmin: () => profile?.role === "superadmin",
  };
})();
