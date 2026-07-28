const crypto = require("crypto");

const TERMINAL = new Set(["completed", "audio_incomplete", "needs_auth", "failed"]);
const MAX_HISTORY = 40;

function isoNow() {
  return new Date().toISOString();
}

function publicJob(job) {
  if (!job) return null;
  return {
    ok: job.status === "completed",
    jobId: job.id,
    status: job.status,
    phase: job.phase,
    profile: job.profile,
    playlistName: job.playlistName,
    playlistKey: job.playlistKey,
    limit: job.limit,
    coalesced: job.coalesced === true,
    lastErrorCode: job.lastErrorCode || "",
    error: job.error || "",
    trackCount: Number(job.trackCount || 0),
    audioCount: Number(job.audioCount || 0),
    alreadyDownloadedCount: Number(job.alreadyDownloadedCount || 0),
    requestedDownloadCount: Number(job.requestedDownloadCount || 0),
    schemaVersion: Number(job.schemaVersion || 0),
    authUrl: job.authUrl || "",
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    completedAt: job.completedAt || "",
    history: job.history.map((entry) => ({ phase: entry.phase, at: entry.at }))
  };
}

function createDownloadJobManager(options = {}) {
  const profile = String(options.profile || "default");
  const jobs = new Map();
  let activeId = "";

  function activeJob() {
    const job = activeId ? jobs.get(activeId) : null;
    return job && !TERMINAL.has(job.status) ? job : null;
  }

  function update(job, patch) {
    const previousPhase = job.phase;
    Object.assign(job, patch, { updatedAt: isoNow() });
    if (patch.phase && patch.phase !== previousPhase) {
      job.history.push({ phase: patch.phase, at: job.updatedAt });
      if (job.history.length > MAX_HISTORY) job.history.splice(0, job.history.length - MAX_HISTORY);
    }
    return publicJob(job);
  }

  function finish(job, patch) {
    const status = String(patch.status || (patch.ok === false ? "failed" : "completed"));
    update(job, {
      ...patch,
      status,
      phase: String(patch.phase || status),
      completedAt: isoNow()
    });
    if (activeId === job.id) activeId = "";
    return publicJob(job);
  }

  function enqueue(request, executor) {
    const key = String(request.key || "");
    const current = activeJob();
    if (current) {
      if (current.key === key) {
        current.coalesced = true;
        return { accepted: true, coalesced: true, job: publicJob(current) };
      }
      return {
        accepted: false,
        busy: true,
        lastErrorCode: "download_busy",
        job: publicJob(current)
      };
    }
    const now = isoNow();
    const job = {
      id: crypto.randomUUID(),
      key,
      profile,
      playlistName: String(request.playlistName || ""),
      playlistKey: String(request.playlistKey || ""),
      limit: Number(request.limit || 0),
      status: "queued",
      phase: "queued",
      coalesced: false,
      lastErrorCode: "",
      error: "",
      trackCount: 0,
      audioCount: 0,
      alreadyDownloadedCount: 0,
      requestedDownloadCount: 0,
      schemaVersion: 0,
      createdAt: now,
      updatedAt: now,
      completedAt: "",
      history: [{ phase: "queued", at: now }]
    };
    jobs.set(job.id, job);
    activeId = job.id;
    Promise.resolve().then(async () => {
      try {
        const result = await executor({
          job: publicJob(job),
          setPhase: (phase, patch = {}) => update(job, { ...patch, status: phase, phase }),
          finish: (patch = {}) => finish(job, patch)
        });
        if (!TERMINAL.has(job.status)) finish(job, result || { status: "completed" });
      } catch (error) {
        finish(job, {
          ok: false,
          status: "failed",
          phase: "failed",
          lastErrorCode: String(error && error.code || "download_failed"),
          error: String(error && error.publicMessage || "Playlist download failed.")
        });
      }
    });
    return { accepted: true, coalesced: false, job: publicJob(job) };
  }

  return {
    enqueue,
    get: (id) => publicJob(jobs.get(String(id || ""))),
    getActive: () => publicJob(activeJob()),
    isTerminal: (status) => TERMINAL.has(String(status || ""))
  };
}

module.exports = {
  createDownloadJobManager,
  publicJob
};
