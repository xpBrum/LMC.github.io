(() => {
  const pageSize = 25;
  const root = document.getElementById("lmc-notifications");
  let client, userId, timer, requestVersion = 0;
  let items = [], unread = 0, expandedId = "", errorMessage = "", hasMore = false;
  let open = false, loading = false;
  const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);

  function render() {
    const badge = errorMessage ? "!" : unread > 0 ? (unread > 99 ? "99+" : unread) : "";
    root.innerHTML = `<button type="button" class="lmc-bell" aria-label="Notificações${unread ? `, ${unread} não ${unread === 1 ? "lida" : "lidas"}` : ""}" aria-expanded="${open}">
      <svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/></svg>
      ${badge ? `<span class="lmc-notification-badge">${badge}</span>` : ""}
    </button>${open ? `<section class="lmc-notification-panel" aria-label="Lista de notificações">
      <div class="lmc-notification-heading"><h2>Notificações</h2><button type="button" data-close>Fechar</button></div>
      <div id="lmc-push-controls"></div>
      ${errorMessage ? `<p role="alert">${escapeHtml(errorMessage)}</p><button type="button" data-retry>Tentar novamente</button>` : ""}
      ${!errorMessage && !items.length ? `<p>${loading ? "Carregando…" : "Nenhuma notificação."}</p>` : ""}
      <ul>${items.map((item) => `<li>
        <button type="button" class="lmc-notification-item${item.is_read ? "" : " unread"}" data-id="${escapeHtml(item.id)}" aria-expanded="${item.id === expandedId}">
          <strong>${escapeHtml(item.tenant_name)}</strong><span>${escapeHtml(item.message)}</span>
          <small>${escapeHtml(new Date(item.created_at).toLocaleString("pt-BR"))}${item.is_read ? "" : " · Não lida"}</small>
        </button>
        ${item.id === expandedId ? `<p class="lmc-notification-detail">${escapeHtml(item.message)} ${item.is_read ? "Marcada como lida." : "Não lida."}</p>` : ""}
      </li>`).join("")}</ul>
      ${hasMore ? `<button type="button" data-more ${loading ? "disabled" : ""}>Carregar anteriores</button>` : ""}
    </section>` : ""}`;
    root.querySelector(".lmc-bell").addEventListener("click", () => {
      open = !open;
      render();
      if (open) refresh();
    });
    root.querySelector("[data-close]")?.addEventListener("click", () => {
      open = false;
      render();
      root.querySelector(".lmc-bell").focus();
    });
    root.querySelector("[data-retry]")?.addEventListener("click", refresh);
    root.querySelector("[data-more]")?.addEventListener("click", () => load(true));
    window.LMCPush.render();
    root.querySelectorAll("[data-id]").forEach((button) => {
      button.addEventListener("click", () => readNotification(button.dataset.id));
    });
  }

  async function load(append = false) {
    if (!client || loading) return;
    loading = true;
    const version = requestVersion;
    render();
    try {
      const { data, error } = await client.rpc("list_agenda_notifications", {
        p_limit: pageSize, p_offset: append ? items.length : 0,
      });
      if (error) throw error;
      if (version !== requestVersion) return;
      if (!Array.isArray(data)) throw new Error("Resposta de notificações inválida.");
      unread = data.length ? Number(data[0].unread_count) : (append ? unread : 0);
      if (!Number.isSafeInteger(unread) || unread < 0) throw new Error("Contagem de notificações inválida.");
      const previous = append ? items : [];
      const ids = new Set(previous.map((item) => item.id));
      items = previous.concat(data.filter((item) => !ids.has(item.id)));
      hasMore = data.length === pageSize;
      errorMessage = "";
    } catch (error) {
      if (version !== requestVersion) return;
      errorMessage = `Não foi possível carregar as notificações: ${error.message}`;
      console.error("Could not load agenda notifications.", error);
    } finally {
      if (version === requestVersion) {
        loading = false;
        render();
      }
    }
  }

  function refresh() { return load(false); }

  async function readNotification(id) {
    const item = items.find((entry) => entry.id === id);
    if (!item) return;
    expandedId = expandedId === id ? "" : id;
    render();
    if (!expandedId || item.is_read) return;
    const version = requestVersion;
    try {
      const { error } = await client.from("agenda_notification_reads").upsert(
        { notification_id: id, user_id: userId },
        { onConflict: "notification_id,user_id", ignoreDuplicates: true },
      );
      if (error) throw error;
      if (version !== requestVersion) return;
      requestVersion++;
      loading = false;
      item.is_read = true;
      unread = Math.max(0, unread - 1);
      render();
      refresh();
    } catch (error) {
      if (version !== requestVersion) return;
      errorMessage = `Não foi possível marcar a notificação como lida: ${error.message}`;
      console.error("Could not mark agenda notification as read.", error);
      render();
    }
  }

  function start(nextClient, nextUserId) {
    if (client === nextClient && userId === nextUserId) return;
    stop();
    client = nextClient;
    userId = nextUserId;
    window.LMCPush.start(client, userId);
    render();
    refresh();
    timer = setInterval(refresh, 20000);
  }

  function stop() {
    requestVersion++;
    clearInterval(timer);
    client = undefined;
    userId = undefined;
    loading = false;
    items = [];
    unread = 0;
    expandedId = "";
    errorMessage = "";
    hasMore = false;
    open = false;
    window.LMCPush.stop();
    root.innerHTML = "";
  }

  window.LMCNotifications = { start, stop, refresh };
})();
