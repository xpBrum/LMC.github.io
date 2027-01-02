(() => {
  function mount(section, { client, tenantId, currentTenantId }) {
    const form = section.querySelector("#lmc-icloud-form");
    const account = form.elements.namedItem("account");
    const password = form.elements.namedItem("password");
    const calendar = form.elements.namedItem("calendar");
    const discover = section.querySelector("#lmc-icloud-discover");
    const connect = section.querySelector("#lmc-icloud-connect");
    const disconnect = section.querySelector("#lmc-icloud-disconnect");
    const connection = section.querySelector("#lmc-icloud-connection");
    const message = section.querySelector("#lmc-icloud-message");
    const live = () => section.isConnected && currentTenantId() === tenantId;
    let connected = false;
    let discovered = false;

    function busy(value) {
      account.disabled = value;
      password.disabled = value;
      calendar.disabled = value || !discovered;
      discover.disabled = value;
      connect.disabled = value || !discovered;
      disconnect.disabled = value || !connected;
    }

    function clearCalendars() {
      discovered = false;
      calendar.replaceChildren();
    }

    async function invoke(action, fields = {}) {
      const { data, error } = await client.functions.invoke("icloud-connection", {
        body: { action, tenantId, ...fields },
      });
      if (error) {
        let detail = error.message || "Erro ao acessar a conexão iCloud.";
        if (error.context instanceof Response) {
          try {
            const body = await error.context.json();
            if (typeof body?.error === "string") detail = body.error;
          } catch {
            // A mensagem original continua disponível quando a resposta não é JSON.
          }
        }
        throw new Error(detail);
      }
      if (data?.error) throw new Error(data.error);
      if (!data || typeof data !== "object") throw new Error("Resposta iCloud inválida.");
      return data;
    }

    async function status() {
      const data = await invoke("status");
      if (!live()) return;
      if (data.connection !== null && (typeof data.connection !== "object" ||
          typeof data.connection.apple_account !== "string")) {
        throw new Error("Estado da conexão iCloud inválido.");
      }
      connected = Boolean(data.connection);
      connection.textContent = connected
        ? `Conta conectada: ${data.connection.apple_account}.`
        : "Nenhuma conta iCloud conectada.";
    }

    async function run(operation) {
      if (!live()) return;
      busy(true);
      message.textContent = "Processando…";
      try {
        await operation();
      } catch (error) {
        if (live()) message.textContent = `Não foi possível concluir: ${error.message}`;
      } finally {
        if (live()) busy(false);
      }
    }

    function credentialsChanged() {
      clearCalendars();
      busy(false);
    }
    account.addEventListener("input", credentialsChanged);
    password.addEventListener("input", credentialsChanged);
    discover.addEventListener("click", () => run(async () => {
      clearCalendars();
      const data = await invoke("discover", { account: account.value, password: password.value });
      if (!live()) return;
      if (!Array.isArray(data.calendars)) throw new Error("Lista de agendas inválida.");
      calendar.replaceChildren();
      for (const item of data.calendars) {
        if (typeof item?.url !== "string" || typeof item?.name !== "string") {
          throw new Error("Lista de agendas inválida.");
        }
        const option = document.createElement("option");
        option.value = item.url;
        option.textContent = item.name;
        calendar.append(option);
      }
      discovered = data.calendars.length > 0;
      message.textContent = discovered ? "Selecione a agenda e confirme a conexão." : "Nenhuma agenda iCloud foi encontrada.";
    }));
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!discovered) return;
      run(async () => {
        await invoke("connect", { account: account.value, password: password.value, calendarUrl: calendar.value });
        password.value = "";
        clearCalendars();
        if (!live()) return;
        try {
          await status();
        } catch (error) {
          throw new Error(`A conexão foi salva, mas o estado não pôde ser atualizado: ${error.message}`);
        }
        message.textContent = "Conexão salva. A sincronização ainda não está disponível.";
      });
    });
    disconnect.addEventListener("click", () => {
      if (!window.confirm("Desconectar a conta iCloud desta empresa? Os eventos não serão excluídos.")) return;
      run(async () => {
        await invoke("disconnect");
        password.value = "";
        clearCalendars();
        if (!live()) return;
        try {
          await status();
        } catch (error) {
          throw new Error(`A conta foi desconectada, mas o estado não pôde ser atualizado: ${error.message}`);
        }
        message.textContent = "Conta desconectada.";
      });
    });
    run(async () => {
      await status();
      if (live()) message.textContent = "";
    });
  }

  window.LMCICloudSettings = { mount };
})();
