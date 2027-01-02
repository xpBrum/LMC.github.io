function validFingerprint(value) {
  return typeof value === "string" && value.length > 0;
}

/**
 * Compare normalized event fingerprints from the last successful synchronization
 * with the current copies. A null copy represents a confirmed absence, not a
 * failed or incomplete provider query.
 */
export function reconcileCalendarEvent({ base, local, remote, localComplete, remoteComplete }) {
  if (typeof localComplete !== "boolean" || typeof remoteComplete !== "boolean") {
    throw new TypeError("Calendar query completeness must be specified.");
  }
  if (!localComplete || !remoteComplete) return "unavailable";
  if ((local !== null && !validFingerprint(local)) ||
      (remote !== null && !validFingerprint(remote))) {
    throw new TypeError("Event fingerprints must be nonempty strings or null.");
  }
  if (base === null) {
    if (local !== null && remote !== null) return "conflict";
    if (local !== null) return "export";
    if (remote !== null) return "import";
    return "none";
  }
  if (!base || !validFingerprint(base.local) || !validFingerprint(base.remote)) {
    throw new TypeError("Linked events need both previous fingerprints.");
  }
  if (local === null && remote === null) return "both-absent";
  if (local === null || remote === null) return "deletion-conflict";

  const localChanged = local !== base.local;
  const remoteChanged = remote !== base.remote;
  if (localChanged && remoteChanged) return local === remote ? "converged" : "conflict";
  if (localChanged) return "export";
  if (remoteChanged) return "import";
  return "none";
}
