const PAGE_SIZE = 500;
const MAX_PAGES = 2000;

export function createICloudSyncStore({ client, tenantId, calendarUrl }) {
  if (!client || typeof client.rpc !== "function" || typeof tenantId !== "string" ||
      !tenantId || typeof calendarUrl !== "string" || !calendarUrl) {
    throw new TypeError("Armazenamento da sincronização inválido.");
  }
  const context = { p_tenant: tenantId, p_calendar_url: calendarUrl };

  async function allRows(method) {
    const rows = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      const start = page * PAGE_SIZE;
      const { data, error } = await client.rpc(method, context).range(start, start + PAGE_SIZE - 1);
      if (error) throw new Error("Não foi possível consultar os vínculos da agenda.", { cause: error });
      if (!Array.isArray(data) || data.length > PAGE_SIZE) throw new Error("Resposta de vínculos da agenda inválida.");
      rows.push(...data);
      if (data.length < PAGE_SIZE) return rows;
    }
    throw new Error("Limite de consulta dos vínculos da agenda excedido.");
  }

  return {
    async links() {
      const [rows, conflicts] = await Promise.all([
        allRows("lmc_icloud_list_links"), allRows("lmc_icloud_list_conflicts"),
      ]);
      if (rows.some((row) => !row || [row.id, row.local_kind, row.local_id, row.remote_url,
        row.local_fingerprint, row.remote_fingerprint].some((value) => typeof value !== "string" || !value) ||
        !Number.isSafeInteger(row.version) || row.version < 0) ||
        conflicts.some((row) => !row || typeof row.link_id !== "string" || !row.link_id)) {
        throw new Error("Vínculos ou conflitos inconsistentes.");
      }
      const linkIds = new Set(rows.map((row) => row.id));
      const conflicted = new Set(conflicts.map((row) => row.link_id));
      if (linkIds.size !== rows.length || conflicted.size !== conflicts.length ||
          conflicts.some((row) => !linkIds.has(row.link_id))) {
        throw new Error("Vínculos ou conflitos inconsistentes.");
      }
      return rows.map((row) => ({
        id: row.id,
        localId: `${row.local_kind}:${row.local_id}`,
        remoteId: row.remote_url,
        localFingerprint: row.local_fingerprint,
        remoteFingerprint: row.remote_fingerprint,
        version: row.version,
        hasConflict: conflicted.has(row.id),
      }));
    },
    async saveLink({ link, expectedVersion, localFingerprint, remoteFingerprint, etag }) {
      const { data, error } = await client.rpc("lmc_icloud_update_link", {
        ...context, p_id: link.id, p_expected_version: expectedVersion,
        p_local_fingerprint: localFingerprint, p_remote_fingerprint: remoteFingerprint, p_remote_etag: etag,
      });
      if (error) throw new Error("Não foi possível atualizar o vínculo da agenda.", { cause: error });
      if (!Number.isSafeInteger(data) || data !== expectedVersion + 1) {
        throw new Error("A versão atualizada do vínculo é inválida.");
      }
    },
    async recordConflict({ link, local, remote, reason }) {
      const { error } = await client.rpc("lmc_icloud_record_conflict", {
        ...context, p_link_id: link.id, p_expected_version: link.version, p_reason: reason,
        p_local_fingerprint: local?.fingerprint ?? null,
        p_remote_fingerprint: remote?.fingerprint ?? null,
      });
      if (error) throw new Error("Não foi possível registrar o conflito da agenda.", { cause: error });
    },
  };
}
