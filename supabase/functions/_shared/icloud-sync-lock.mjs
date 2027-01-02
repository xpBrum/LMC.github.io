const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function withICloudSyncLock({ client, tenantId, calendarUrl, run }) {
  if (!client || typeof client.rpc !== "function" || typeof tenantId !== "string" ||
      typeof calendarUrl !== "string" || typeof run !== "function") {
    throw new TypeError("Configuração do bloqueio de sincronização inválida.");
  }
  let acquired;
  try {
    acquired = await client.rpc("lmc_icloud_acquire_sync", { p_tenant: tenantId, p_calendar_url: calendarUrl });
  } catch (error) {
    throw new Error("Não foi possível confirmar o bloqueio da sincronização. Verifique antes de tentar novamente.", { cause: error });
  }
  if (!acquired || typeof acquired !== "object") {
    throw new Error("Resposta inválida ao solicitar o bloqueio. Verifique antes de tentar novamente.");
  }
  if (acquired.error) {
    throw new Error("Não foi possível iniciar a sincronização: outra execução pode estar em andamento ou aguardando recuperação.", { cause: acquired.error });
  }
  if (typeof acquired.data !== "string" || !uuid.test(acquired.data)) {
    throw new Error("O servidor retornou um bloqueio inválido. Verifique antes de tentar novamente.");
  }
  let result;
  try {
    result = await run();
  } catch (error) {
    throw new Error("A sincronização foi interrompida e permanece bloqueada para verificação.", { cause: error });
  }
  let released;
  try {
    released = await client.rpc("lmc_icloud_release_sync", { p_tenant: tenantId, p_token: acquired.data });
  } catch (error) {
    throw new Error("A sincronização terminou, mas não foi possível confirmar a liberação do bloqueio.", { cause: error });
  }
  if (!released || typeof released !== "object") {
    throw new Error("A sincronização terminou, mas não foi possível confirmar a liberação do bloqueio.");
  }
  if (released.error) {
    throw new Error("A sincronização terminou, mas não foi possível liberar o bloqueio.", { cause: released.error });
  }
  return result;
}
