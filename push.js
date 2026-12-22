(() => {
  let client;
  let userId;
  let active = false;
  let busy = false;
  let message = "";
  let generation = 0;

  function supported() {
    return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  }

  function render() {
    const root = document.getElementById("lmc-push-controls");
    if (!root) return;
    root.replaceChildren();
    const description = document.createElement("p");
    description.textContent = supported()
      ? "Receba avisos neste dispositivo, inclusive com o aplicativo fechado."
      : "Notificações push não disponíveis neste navegador. No iPhone, instale o app pela tela inicial.";
    root.append(description);
    if (supported()) {
      const button = document.createElement("button");
      button.type = "button";
      button.disabled = busy || !client;
      button.textContent = active ? "Desativar notificações neste dispositivo" : "Ativar notificações neste dispositivo";
      button.addEventListener("click", () => toggle());
      root.append(button);
      if (active) {
        const testButton = document.createElement("button");
        testButton.type = "button";
        testButton.disabled = busy || !client;
        testButton.textContent = "Enviar notificação de teste";
        testButton.addEventListener("click", () => sendTest());
        root.append(testButton);
      }
    }
    if (message) {
      const status = document.createElement("p");
      status.setAttribute("role", "status");
      status.textContent = message;
      root.append(status);
    }
  }

  function applicationKey(base64) {
    const padded = (base64 + "=".repeat((4 - base64.length % 4) % 4))
      .replace(/-/g, "+").replace(/_/g, "/");
    return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
  }

  async function currentSubscription() {
    let timer;
    let registration;
    try {
      registration = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error("O aplicativo não ficou pronto para notificações.")), 10000);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
    return { registration, subscription: await registration.pushManager.getSubscription() };
  }

  async function start(nextClient, nextUserId) {
    const version = ++generation;
    client = nextClient;
    userId = nextUserId;
    active = false;
    message = "";
    if (!supported()) {
      render();
      return;
    }
    busy = true;
    render();
    try {
      const { subscription } = await currentSubscription();
      if (subscription) {
        const { data, error } = await nextClient.from("push_subscriptions")
          .select("id").eq("endpoint", subscription.endpoint).eq("user_id", nextUserId).maybeSingle();
        if (error) throw error;
        if (version === generation) active = Boolean(data);
      }
    } catch (error) {
      console.error("Não foi possível verificar as notificações push.", error);
      if (version === generation) message = `Não foi possível verificar as notificações: ${error.message}`;
    } finally {
      if (version === generation) {
        busy = false;
        render();
      }
    }
  }

  async function enable() {
    const permission = await Notification.requestPermission();
    if (permission !== "granted") {
      throw new Error("Permissão não concedida. Verifique as configurações do navegador.");
    }
    const { registration, subscription: previous } = await currentSubscription();
    if (previous && !(await previous.unsubscribe())) {
      throw new Error("Não foi possível substituir a inscrição anterior.");
    }
    const { data: key, error: keyError } = await client.rpc("push_public_key");
    if (keyError) throw keyError;
    if (typeof key !== "string" || !key) throw new Error("O serviço de notificações ainda não está configurado.");
    const subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: applicationKey(key),
    });
    try {
      const serialized = subscription.toJSON();
      if (!serialized.endpoint || !serialized.keys?.p256dh || !serialized.keys?.auth) {
        throw new Error("O navegador retornou uma inscrição incompleta.");
      }
      const { error } = await client.from("push_subscriptions").insert({
        endpoint: serialized.endpoint,
        p256dh: serialized.keys.p256dh,
        auth_key: serialized.keys.auth,
      });
      if (error?.code === "23514") throw new Error("O serviço de notificações deste navegador não é compatível.");
      if (error) throw error;
      active = true;
    } catch (error) {
      if (!(await subscription.unsubscribe())) {
        console.error("Não foi possível cancelar a inscrição push incompleta.");
      }
      throw error;
    }
  }

  async function disable() {
    if (!supported()) return;
    const { subscription } = await currentSubscription();
    if (!subscription) {
      active = false;
      return;
    }
    const { error } = await client.from("push_subscriptions")
      .delete().eq("endpoint", subscription.endpoint).eq("user_id", userId);
    if (error) throw error;
    active = false;
    if (!(await subscription.unsubscribe())) {
      throw new Error("Não foi possível cancelar as notificações no navegador.");
    }
  }

  async function toggle() {
    if (busy || !client) return;
    busy = true;
    message = "";
    render();
    try {
      if (active) {
        await disable();
        message = "Notificações desativadas neste dispositivo.";
      } else {
        await enable();
        message = "Notificações ativadas neste dispositivo.";
      }
    } catch (error) {
      console.error("Não foi possível alterar as notificações push.", error);
      message = `Não foi possível alterar as notificações: ${error.message}`;
    } finally {
      busy = false;
      render();
    }
  }

  async function sendTest() {
    if (busy || !client || !active) return;
    busy = true;
    message = "";
    render();
    try {
      const { subscription } = await currentSubscription();
      if (!subscription) throw new Error("A inscrição deste dispositivo não foi encontrada.");
      const { error } = await client.rpc("push_enqueue_test", { p_endpoint: subscription.endpoint });
      if (error) throw error;
      message = "Teste solicitado. A notificação pode levar até um minuto.";
    } catch (error) {
      console.error("Não foi possível solicitar uma notificação de teste.", error);
      message = `Não foi possível enviar o teste: ${error.message}`;
    } finally {
      busy = false;
      render();
    }
  }

  async function beforeSignOut() {
    if (busy) throw new Error("Aguarde a conclusão da configuração de notificações.");
    if (active) await disable();
  }

  function stop() {
    generation++;
    client = undefined;
    userId = undefined;
    active = false;
    busy = false;
    message = "";
  }

  window.LMCPush = { start, stop, render, beforeSignOut };
})();
