import { reconcileCalendarEvent } from "./calendar-reconciliation.mjs";

function indexItems(items) {
  if (!Array.isArray(items)) throw new TypeError("Calendar snapshot must be an array.");
  const index = new Map();
  for (const item of items) {
    if (!item || typeof item.id !== "string" || !item.id ||
        typeof item.fingerprint !== "string" || !item.fingerprint ||
        typeof item.supported !== "boolean" || index.has(item.id)) {
      throw new TypeError("Invalid or duplicate calendar item.");
    }
    index.set(item.id, item);
  }
  return index;
}

export function planCalendarSync({ links, localItems, remoteItems, localComplete, remoteComplete }) {
  if (typeof localComplete !== "boolean" || typeof remoteComplete !== "boolean") {
    throw new TypeError("Calendar snapshot completeness must be specified.");
  }
  if (!localComplete || !remoteComplete) {
    return { available: false, linked: [], unlinkedLocal: [], unlinkedRemote: [] };
  }
  const local = indexItems(localItems);
  const remote = indexItems(remoteItems);
  if (!Array.isArray(links)) throw new TypeError("Calendar links must be an array.");
  const localLinked = new Set();
  const remoteLinked = new Set();
  const linked = links.map((link) => {
    if (!link || typeof link.localId !== "string" || !link.localId ||
        typeof link.remoteId !== "string" || !link.remoteId ||
        localLinked.has(link.localId) || remoteLinked.has(link.remoteId)) {
      throw new TypeError("Invalid or duplicate calendar link.");
    }
    localLinked.add(link.localId);
    remoteLinked.add(link.remoteId);
    const localItem = local.get(link.localId);
    const remoteItem = remote.get(link.remoteId);
    const action = reconcileCalendarEvent({
      base: { local: link.localFingerprint, remote: link.remoteFingerprint },
      local: localItem?.fingerprint ?? null,
      remote: remoteItem?.fingerprint ?? null,
      localComplete: true, remoteComplete: true,
    });
    return {
      localId: link.localId, remoteId: link.remoteId,
      action: localItem?.supported === false || remoteItem?.supported === false ? "unsupported" : action,
    };
  });
  return {
    available: true,
    linked,
    unlinkedLocal: [...local.keys()].filter((id) => !localLinked.has(id)),
    unlinkedRemote: [...remote.keys()].filter((id) => !remoteLinked.has(id)),
  };
}
