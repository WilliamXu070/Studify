const assert = require("assert");
const test = require("node:test");

const { createDownloadJobManager } = require("../src/download-jobs");

function until(predicate, timeoutMs = 2000) {
  const startedAt = Date.now();
  return new Promise((resolve, reject) => {
    function check() {
      const value = predicate();
      if (value) {
        resolve(value);
        return;
      }
      if (Date.now() - startedAt > timeoutMs) {
        reject(new Error("Timed out waiting for download job."));
        return;
      }
      setTimeout(check, 5);
    }
    check();
  });
}

test("download jobs expose ordered, sanitized progress and terminal counts", async () => {
  const jobs = createDownloadJobManager({ profile: "soulseek-first-run" });
  const secret = "never-publish";
  const queued = jobs.enqueue({
    key: "playlist|1",
    playlistName: "Canary",
    playlistKey: "spotify:playlist:AAAAAAAAAAAAAAAAAAAAAA",
    limit: 1
  }, async ({ setPhase }) => {
    for (const phase of [
      "preflight",
      "exporting_metadata",
      "searching",
      "downloading",
      "converting",
      "mapping",
      "indexing"
    ]) {
      setPhase(phase);
    }
    return {
      status: "completed",
      trackCount: 1,
      audioCount: 1,
      schemaVersion: 3,
      password: secret,
      toolPath: "C:\\private\\sldl.exe"
    };
  });
  assert.equal(queued.accepted, true);
  assert.equal(queued.job.status, "queued");

  const completed = await until(() => {
    const current = jobs.get(queued.job.jobId);
    return current && current.status === "completed" ? current : null;
  });
  assert.equal(completed.ok, true);
  assert.equal(completed.profile, "soulseek-first-run");
  assert.equal(completed.trackCount, 1);
  assert.equal(completed.audioCount, 1);
  assert.equal(completed.schemaVersion, 3);
  assert.deepEqual(
    completed.history.map((entry) => entry.phase),
    ["queued", "preflight", "exporting_metadata", "searching", "downloading", "converting", "mapping", "indexing", "completed"]
  );
  assert.doesNotMatch(JSON.stringify(completed), new RegExp(secret));
  assert.doesNotMatch(JSON.stringify(completed), /toolPath|sldl\.exe/);
});

test("identical active jobs coalesce while different requests return download_busy", async () => {
  const jobs = createDownloadJobManager({ profile: "soulseek-first-run" });
  let release;
  let executionCount = 0;
  const gate = new Promise((resolve) => { release = resolve; });
  const request = {
    key: "same",
    playlistName: "Canary",
    playlistKey: "spotify:playlist:AAAAAAAAAAAAAAAAAAAAAA",
    limit: 1
  };
  const first = jobs.enqueue(request, async () => {
    executionCount += 1;
    await gate;
    return { status: "completed" };
  });
  const duplicate = jobs.enqueue(request, async () => {
    executionCount += 1;
    return { status: "completed" };
  });
  const busy = jobs.enqueue({ ...request, key: "different" }, async () => ({ status: "completed" }));

  assert.equal(duplicate.accepted, true);
  assert.equal(duplicate.coalesced, true);
  assert.equal(duplicate.job.jobId, first.job.jobId);
  assert.equal(busy.accepted, false);
  assert.equal(busy.lastErrorCode, "download_busy");
  release();
  await until(() => jobs.get(first.job.jobId).status === "completed");
  assert.equal(executionCount, 1);
});

test("executor failures become stable public failure codes", async () => {
  const jobs = createDownloadJobManager({ profile: "soulseek-first-run" });
  const queued = jobs.enqueue({
    key: "failure",
    playlistName: "Canary",
    playlistKey: "spotify:playlist:AAAAAAAAAAAAAAAAAAAAAA",
    limit: 1
  }, async () => {
    const error = new Error("The downloader echoed private-user:private-password.");
    error.code = "managed_identity_unsupported";
    throw error;
  });
  const failed = await until(() => {
    const current = jobs.get(queued.job.jobId);
    return current && current.status === "failed" ? current : null;
  });
  assert.equal(failed.ok, false);
  assert.equal(failed.lastErrorCode, "managed_identity_unsupported");
  assert.equal(failed.error, "Playlist download failed.");
  assert.doesNotMatch(JSON.stringify(failed), /private-user|private-password/);
});
