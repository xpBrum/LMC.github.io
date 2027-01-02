import { planCalendarSync } from "./calendar-sync-plan.mjs";

function validVersion(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function validEtag(value) {
  return typeof value === "string" && value.trim().length > 0;
}

export async function executeLinkedCalendarSync({ withExclusiveLock, loadSnapshot, writeRemote, writeLocal, saveLink, recordConflict }) {
  for (const fn of [withExclusiveLock, loadSnapshot, writeRemote, writeLocal, saveLink, recordConflict]) {
    if (typeof fn !== "function") throw new TypeError("Calendar synchronization adapter is incomplete.");
  }
  return withExclusiveLock(async () => {
    const snapshot = await loadSnapshot();
    const plan = planCalendarSync(snapshot);
    if (!plan.available) throw new Error("Não foi possível consultar as duas agendas integralmente.");
    const localItems = new Map(snapshot.localItems.map((item) => [item.id, item]));
    const remoteItems = new Map(snapshot.remoteItems.map((item) => [item.id, item]));
    const links = new Map(snapshot.links.map((link) => [link.localId, link]));
    const scopeVersions = new Map();
    for (const decision of plan.linked) {
      const link = links.get(decision.localId);
      if (!validVersion(link.version) || typeof link.hasConflict !== "boolean") {
        throw new Error("Versão ou estado do vínculo de agenda inválido.");
      }
      if (link.hasConflict || !["export", "import", "converged"].includes(decision.action)) continue;
      const local = localItems.get(decision.localId);
      const remote = remoteItems.get(decision.remoteId);
      if (!local || !remote || !validVersion(local.version) || !validEtag(remote.etag)) {
        throw new Error("Compromisso sem versão necessária para sincronização.");
      }
      if (decision.action !== "import") continue;
      if (typeof local.versionScope !== "string" || !local.versionScope) {
        throw new Error("Compromisso sem versão necessária para sincronização.");
      }
      if (scopeVersions.has(local.versionScope) && scopeVersions.get(local.versionScope) !== local.version) {
        throw new Error("Versões inconsistentes na consulta da agenda.");
      }
      scopeVersions.set(local.versionScope, local.version);
    }
    const result = { exported: 0, imported: 0, converged: 0, conflicts: 0,
      unlinkedLocal: plan.unlinkedLocal, unlinkedRemote: plan.unlinkedRemote };

    for (const decision of plan.linked) {
      const link = links.get(decision.localId);
      const local = localItems.get(decision.localId);
      const remote = remoteItems.get(decision.remoteId);
      if (link.hasConflict) {
        result.conflicts++;
        continue;
      }
      if (["conflict", "deletion-conflict", "unsupported"].includes(decision.action)) {
        await recordConflict({ link, local, remote, reason: decision.action });
        result.conflicts++;
        continue;
      }
      if (decision.action === "none" || decision.action === "both-absent") continue;
      let localFingerprint = local.fingerprint;
      let remoteFingerprint = remote.fingerprint;
      let etag = remote.etag;
      if (decision.action === "export") {
        const written = await writeRemote({ link, local, remote, expectedEtag: remote.etag });
        if (!written || written.fingerprint !== local.fingerprint || !validEtag(written.etag)) {
          throw new Error("Não foi possível confirmar a versão gravada no iCloud.");
        }
        remoteFingerprint = written.fingerprint;
        etag = written.etag;
        result.exported++;
      } else if (decision.action === "import") {
        const expectedVersion = scopeVersions.get(local.versionScope);
        const written = await writeLocal({ link, local: { ...local, version: expectedVersion }, remote, expectedVersion });
        if (!written || written.fingerprint !== remote.fingerprint || !validVersion(written.version) ||
            written.version !== expectedVersion + 1) {
          throw new Error("Não foi possível confirmar a versão gravada na plataforma.");
        }
        scopeVersions.set(local.versionScope, written.version);
        localFingerprint = written.fingerprint;
        result.imported++;
      } else if (decision.action === "converged") {
        result.converged++;
      } else {
        throw new Error("Decisão de sincronização desconhecida.");
      }
      await saveLink({ link, expectedVersion: link.version, localFingerprint, remoteFingerprint, etag });
    }
    return result;
  });
}
