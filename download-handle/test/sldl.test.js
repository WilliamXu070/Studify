const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const test = require("node:test");
const { playlistCsv } = require("../src/csv");
const { buildMetadataCache } = require("../src/studify-cache");
const {
  applyAudioFilesToCache,
  audioFileSignatures,
  buildCredentialHelperEnv,
  buildSldlEnv,
  createSldlCredentialConfig,
  deleteSoulseekCredential,
  ensureManagedSoulseekIdentity,
  mapFinalizedAudioFiles,
  planSldl,
  prepareSldlInputCsv,
  probeSoulseekCredentials,
  qualifiedCandidateAudioValidation,
  readSoulseekCredential,
  reconcileDownloadedMedia,
  resolveSoulseekProfile,
  runSldlForCache,
  scanAudioFiles,
  sweepStaleSldlCredentialConfigs,
  soulseekCredentialStatus,
  soulseekCredentials,
  soulseekCredentialTarget,
  writeSoulseekCredential
} = require("../src/sldl");

const PLAYLIST_ID = "AbCdEfGhIjKlMnOpQrStUv";
const PLAYLIST_KEY = `spotify:playlist:${PLAYLIST_ID}`;
const FIRST_TRACK = "spotify:track:aaaaaaaaaaaaaaaaaaaaaa";
const SECOND_TRACK = "spotify:track:bbbbbbbbbbbbbbbbbbbbbb";

function mockPlaylist() {
  return {
    id: PLAYLIST_ID,
    uri: PLAYLIST_KEY,
    name: "Test",
    owner: { display_name: "William" },
    images: []
  };
}

function mockItems() {
  return [
    {
      track: {
        type: "track",
        id: "aaaaaaaaaaaaaaaaaaaaaa",
        uri: FIRST_TRACK,
        name: "First",
        artists: [{ name: "A" }],
        album: { name: "One", images: [] },
        duration_ms: 1
      }
    },
    {
      track: {
        type: "track",
        id: "bbbbbbbbbbbbbbbbbbbbbb",
        uri: SECOND_TRACK,
        name: "Second",
        artists: [{ name: "B" }],
        album: { name: "Two", images: [] },
        duration_ms: 2
      }
    }
  ];
}

test("soulseekCredentials fails closed even when legacy environment variables are present", () => {
  assert.throws(
    () => soulseekCredentials({
      STUDIFY_SOULSEEK_USER: "ignored-user",
      STUDIFY_SOULSEEK_PASS: "ignored-password"
    }),
    (error) => error.code === "soulseek_credentials_missing"
  );
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sldl-env-"));
  const credentialEnv = buildCredentialHelperEnv({
    env: {
      USERPROFILE: "C:\\Users\\William",
      HOME: "C:\\Users\\William",
      STUDIFY_SOULSEEK_USER: "ignored-user",
      STUDIFY_SOULSEEK_PASS: "ignored-password"
    }
  });
  const built = buildSldlEnv({
    dirs: { sldlHome: root },
    env: {
      STUDIFY_SOULSEEK_USER: "ignored-user",
      STUDIFY_SOULSEEK_PASS: "ignored-password",
      SOULSEEK_USER: "ignored-legacy-user",
      SOULSEEK_PASS: "ignored-legacy-password"
    }
  });
  assert.equal("STUDIFY_SOULSEEK_USER" in built.env, false);
  assert.equal("STUDIFY_SOULSEEK_PASS" in built.env, false);
  assert.equal("SOULSEEK_USER" in built.env, false);
  assert.equal("SOULSEEK_PASS" in built.env, false);
  assert.equal(credentialEnv.USERPROFILE, "C:\\Users\\William");
  assert.equal(credentialEnv.HOME, "C:\\Users\\William");
  assert.equal("STUDIFY_SOULSEEK_USER" in credentialEnv, false);
  assert.equal("STUDIFY_SOULSEEK_PASS" in credentialEnv, false);
  assert.equal(built.env.USERPROFILE, root);
  assert.equal(built.env.HOME, root);
});

test("Soulseek credential targets are profile-scoped", () => {
  const cacheRoot = path.join("C:\\", "lab", "state", "soulseek-first-run", "studify-download-cache");
  assert.equal(resolveSoulseekProfile({ cacheRoot, env: {} }), "soulseek-first-run");
  assert.equal(soulseekCredentialTarget("soulseek-first-run"), "Studify/Soulseek/soulseek-first-run");
  assert.throws(
    () => soulseekCredentialTarget("../default"),
    (error) => error.code === "soulseek_profile_invalid"
  );
});

test("scanAudioFiles indexes sldl files that include a Spotify track uri", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sldl-audio-"));
  fs.mkdirSync(path.join(root, "audio"), { recursive: true });
  fs.writeFileSync(path.join(root, "audio", "spotify_track_aaaaaaaaaaaaaaaaaaaaaa.flac"), "audio");
  fs.writeFileSync(path.join(root, "audio", "unmatched.flac"), "audio");
  assert.deepEqual(scanAudioFiles(root), {
    aaaaaaaaaaaaaaaaaaaaaa: "audio/spotify_track_aaaaaaaaaaaaaaaaaaaaaa.flac"
  });
});

test("scanAudioFiles fails closed when two formats claim the same canonical identity", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sldl-audio-duplicate-"));
  fs.mkdirSync(path.join(root, "audio"), { recursive: true });
  fs.writeFileSync(path.join(root, "audio", "spotify_track_aaaaaaaaaaaaaaaaaaaaaa.mp3"), "mp3");
  fs.writeFileSync(path.join(root, "audio", "spotify_track_aaaaaaaaaaaaaaaaaaaaaa.flac"), "flac");

  assert.deepEqual(scanAudioFiles(root), {});
});

test("planSldl uses generated CSV and explicit Exportify-style columns", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sldl-plan-"));
  const csvPath = path.join(root, "Test.csv");
  fs.writeFileSync(csvPath, "Track URI,Track Name,Artist Name(s)\n");
  const cache = buildMetadataCache({ playlist: mockPlaylist(), items: mockItems() });
  const plan = planSldl({
    cache,
    cacheRoot: root,
    playlistKey: PLAYLIST_KEY,
    csvPath,
    sldlBin: "sldl",
    configPath: path.join(root, "tmp", "sldl.conf")
  });
  assert.equal(plan.mode, "csv");
  assert.equal(plan.commands.length, 1);
  assert.deepEqual(plan.missingTrackIds, ["aaaaaaaaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbbbbbbbb"]);
  assert.deepEqual(plan.commands[0].args.slice(0, 5), ["sldl", csvPath, "--input-type", "csv", "--artist-col"]);
  assert.ok(plan.commands[0].args.includes("Artist Name(s)"));
  assert.ok(plan.commands[0].args.includes("Track Name"));
  assert.ok(plan.commands[0].args.includes("Duration (s)"));
  assert.ok(plan.commands[0].args.includes("Track URI"));
  assert.ok(plan.commands[0].args.includes("s"));
  assert.ok(plan.commands[0].args.includes("{uri}"));
  assert.ok(plan.commands[0].args.includes("--desperate"));
  assert.ok(plan.commands[0].args.includes("--no-write-index"));
  assert.equal(plan.commands[0].args.includes("--user"), false);
  assert.equal(plan.commands[0].args.includes("--pass"), false);
  assert.equal(plan.commands[0].args.includes("user"), false);
  assert.equal(plan.commands[0].args.includes("pass"), false);
  assert.equal(plan.commands[0].args[plan.commands[0].args.indexOf("--config") + 1], path.join(root, "tmp", "sldl.conf"));
});

test("planSldl treats valid schema-mapped Desktop files as already downloaded", () => {
  const cacheRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sldl-schema-plan-cache-"));
  const mediaRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sldl-schema-plan-media-"));
  const csvPath = path.join(cacheRoot, "Test.csv");
  fs.writeFileSync(csvPath, "Track URI,Track Name,Artist Name(s)\n");
  fs.writeFileSync(path.join(mediaRoot, "ordinary-name.flac"), "audio");
  const cache = buildMetadataCache({ playlist: mockPlaylist(), items: mockItems() });
  cache.songs[FIRST_TRACK].music = {
    local: "ordinary-name.flac",
    localRoot: mediaRoot,
    status: "audio"
  };
  const plan = planSldl({
    cache,
    cacheRoot,
    mediaRoot,
    playlistKey: PLAYLIST_KEY,
    csvPath,
    sldlBin: "sldl",
    configPath: path.join(cacheRoot, "tmp", "sldl.conf")
  });

  assert.deepEqual(plan.alreadyDownloadedTrackIds, ["aaaaaaaaaaaaaaaaaaaaaa"]);
  assert.deepEqual(plan.missingTrackIds, ["bbbbbbbbbbbbbbbbbbbbbb"]);
});

test("prepareSldlInputCsv gives retry jobs only missing rows and leaves the exported CSV unchanged", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sldl-filtered-input-"));
  const csvPath = path.join(root, "Test.csv");
  const original = playlistCsv(mockItems());
  fs.writeFileSync(csvPath, original, "utf8");

  const prepared = prepareSldlInputCsv({
    csvPath,
    requestedTrackIds: ["bbbbbbbbbbbbbbbbbbbbbb"],
    allTrackIds: ["aaaaaaaaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbbbbbbbb"],
    tmpDir: path.join(root, "tmp")
  });

  assert.equal(prepared.temporary, true);
  assert.notEqual(prepared.csvPath, csvPath);
  assert.equal(fs.readFileSync(csvPath, "utf8"), original);
  const filtered = fs.readFileSync(prepared.csvPath, "utf8");
  assert.doesNotMatch(filtered, /aaaaaaaaaaaaaaaaaaaaaa/);
  assert.match(filtered, /spotify:track:bbbbbbbbbbbbbbbbbbbbbb/);
});

test("runSldlForCache removes its missing-only retry CSV in finally", async () => {
  const cacheRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sldl-filtered-cleanup-cache-"));
  const mediaRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sldl-filtered-cleanup-media-"));
  const cachePath = path.join(cacheRoot, "studify-cache.json");
  const csvPath = path.join(cacheRoot, "Test.csv");
  const existingPath = path.join(mediaRoot, "existing.flac");
  const cache = buildMetadataCache({ playlist: mockPlaylist(), items: mockItems() });
  cache.songs[FIRST_TRACK].music = {
    local: "existing.flac",
    localRoot: mediaRoot,
    status: "audio"
  };
  fs.writeFileSync(existingPath, "existing genuine audio", "utf8");
  fs.writeFileSync(cachePath, `${JSON.stringify(cache, null, 2)}\n`, "utf8");
  fs.writeFileSync(csvPath, playlistCsv(mockItems()), "utf8");

  const result = await runSldlForCache({
    cachePath,
    cacheRoot,
    mediaRoot,
    playlistKey: PLAYLIST_KEY,
    csvPath,
    dryRun: true,
    sldlBin: "sldl-test",
    credentials: { username: "test", password: "secret" },
    configOptions: { platform: "test" }
  });

  assert.equal(result.alreadyDownloadedCount, 1);
  assert.equal(result.requestedDownloadCount, 1);
  assert.equal(
    fs.readdirSync(path.join(cacheRoot, "tmp")).some((name) => name.startsWith("sldl-missing-")),
    false
  );
});

test("temporary sldl configs are restricted, swept, and removed without exposing secrets in command arguments", async () => {
  const cacheRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sldl-config-cache-"));
  const mediaRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sldl-config-media-"));
  const cachePath = path.join(cacheRoot, "studify-cache.json");
  const csvPath = path.join(cacheRoot, "Test.csv");
  const staleDir = path.join(cacheRoot, "tmp", "sldl-credentials-stale");
  fs.mkdirSync(staleDir, { recursive: true });
  fs.writeFileSync(path.join(staleDir, "sldl.conf"), "password = stale\n");
  fs.writeFileSync(
    cachePath,
    `${JSON.stringify(buildMetadataCache({ playlist: mockPlaylist(), items: mockItems().slice(0, 1) }), null, 2)}\n`
  );
  fs.writeFileSync(csvPath, "Track URI,Track Name,Artist Name(s),Album Name,Duration (ms)\n");

  const result = await runSldlForCache({
    cachePath,
    cacheRoot,
    mediaRoot,
    playlistKey: PLAYLIST_KEY,
    csvPath,
    dryRun: true,
    sldlBin: "sldl-test",
    credentials: { username: "config-user", password: "config-secret" },
    configOptions: { platform: "test" }
  });
  const args = result.commands[0];
  const configPath = args[args.indexOf("--config") + 1];

  assert.equal(args.includes("--user"), false);
  assert.equal(args.includes("--pass"), false);
  assert.equal(JSON.stringify(result).includes("config-secret"), false);
  assert.equal(JSON.stringify(result).includes("config-user"), false);
  assert.equal(fs.existsSync(configPath), false);
  assert.deepEqual(
    fs.readdirSync(path.join(cacheRoot, "tmp")).filter((name) => name.startsWith("sldl-credentials-")),
    []
  );
});

test("stale-config sweeping preserves another live Studify process directory", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sldl-live-config-"));
  const liveDir = path.join(tmpRoot, "sldl-credentials-other-process");
  fs.mkdirSync(liveDir);
  fs.writeFileSync(
    path.join(liveDir, ".studify-owner.json"),
    `${JSON.stringify({ pid: process.pid, createdAt: new Date().toISOString() })}\n`
  );
  fs.writeFileSync(path.join(liveDir, "sldl.conf"), "password = active\n");

  assert.equal(sweepStaleSldlCredentialConfigs(tmpRoot), 0);
  assert.equal(fs.existsSync(liveDir), true);
  fs.rmSync(liveDir, { recursive: true, force: true });
});

test("temporary sldl config creation cleans up after ACL failure", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sldl-config-failure-"));
  assert.throws(
    () => createSldlCredentialConfig(tmpRoot, {
      username: "failure-user",
      password: "failure-secret"
    }, {
      platform: "win32",
      aclRestrictor: () => {
        throw new Error("injected ACL failure");
      }
    }),
    /injected ACL failure/
  );
  assert.deepEqual(
    fs.readdirSync(tmpRoot).filter((name) => name.startsWith("sldl-credentials-")),
    []
  );
});

test("runSldlForCache removes its credential config after process launch failure", async () => {
  const cacheRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sldl-process-failure-cache-"));
  const mediaRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sldl-process-failure-media-"));
  const cachePath = path.join(cacheRoot, "studify-cache.json");
  const csvPath = path.join(cacheRoot, "Test.csv");
  fs.writeFileSync(
    cachePath,
    `${JSON.stringify(buildMetadataCache({ playlist: mockPlaylist(), items: mockItems().slice(0, 1) }), null, 2)}\n`
  );
  fs.writeFileSync(csvPath, "Track URI,Track Name,Artist Name(s),Album Name,Duration (ms)\n");

  const result = await runSldlForCache({
    cachePath,
    cacheRoot,
    mediaRoot,
    playlistKey: PLAYLIST_KEY,
    csvPath,
    sldlBin: path.join(cacheRoot, "missing-sldl.exe"),
    credentials: { username: "failure-user", password: "failure-secret" },
    configOptions: { platform: "test" }
  });

  assert.equal(result.ok, false);
  assert.equal(result.commandResults[0].returncode, -1);
  assert.equal(JSON.stringify(result).includes("failure-secret"), false);
  assert.deepEqual(
    fs.readdirSync(path.join(cacheRoot, "tmp")).filter((name) => name.startsWith("sldl-credentials-")),
    []
  );
});

test("sldl output logs redact credentials even if a child process echoes its config", async () => {
  const cacheRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sldl-log-redaction-cache-"));
  const mediaRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sldl-log-redaction-media-"));
  const cachePath = path.join(cacheRoot, "studify-cache.json");
  const csvPath = path.join(cacheRoot, "Test.csv");
  const fakeSldl = path.join(cacheRoot, "fake-sldl.js");
  fs.writeFileSync(
    cachePath,
    `${JSON.stringify(buildMetadataCache({ playlist: mockPlaylist(), items: mockItems().slice(0, 1) }), null, 2)}\n`
  );
  fs.writeFileSync(csvPath, "Track URI,Track Name,Artist Name(s),Album Name,Duration (ms)\n");
  fs.writeFileSync(fakeSldl, [
    "const fs = require('fs');",
    "const args = process.argv.slice(2);",
    "const configPath = args[args.indexOf('--config') + 1];",
    "process.stdout.write(fs.readFileSync(configPath, 'utf8'));",
    "process.stderr.write(fs.readFileSync(configPath, 'utf8'));"
  ].join("\n"));

  const result = await runSldlForCache({
    cachePath,
    cacheRoot,
    mediaRoot,
    playlistKey: PLAYLIST_KEY,
    csvPath: fakeSldl,
    sldlBin: process.execPath,
    credentials: { username: "echo-user", password: "echo-secret" },
    configOptions: { platform: "test" }
  });
  const logs = `${fs.readFileSync(result.stdoutLog, "utf8")}\n${fs.readFileSync(result.stderrLog, "utf8")}`;

  assert.equal(logs.includes("echo-user"), false);
  assert.equal(logs.includes("echo-secret"), false);
  assert.ok(logs.includes("<redacted>"));
});

test("safe Soulseek probe uses print-results mode and always removes its config", async () => {
  const cacheRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sldl-probe-cache-"));
  const fakeSldl = path.join(cacheRoot, "fake-sldl.js");
  const argsPath = path.join(cacheRoot, "probe-args.json");
  fs.writeFileSync(fakeSldl, [
    "const fs = require('fs');",
    "const args = process.argv.slice(2);",
    "const configPath = args[args.indexOf('--config') + 1];",
    "const config = fs.readFileSync(configPath, 'utf8');",
    "if (!config.includes('probe-secret')) process.exit(9);",
    `fs.writeFileSync(${JSON.stringify(argsPath)}, JSON.stringify(args));`
  ].join("\n"));

  const result = await probeSoulseekCredentials({
    cacheRoot,
    profile: "probe-profile",
    sldlBin: process.execPath,
    probeInput: fakeSldl,
    credentials: { username: "probe-user", password: "probe-secret" },
    configOptions: { platform: "test" }
  });
  const args = JSON.parse(fs.readFileSync(argsPath, "utf8"));
  const configPath = args[args.indexOf("--config") + 1];

  assert.equal(result.ok, true);
  assert.equal(result.target, "Studify/Soulseek/probe-profile");
  assert.deepEqual(args.slice(args.indexOf("--input-type"), args.indexOf("--input-type") + 2), ["--input-type", "string"]);
  assert.deepEqual(args.slice(args.indexOf("--number"), args.indexOf("--number") + 2), ["--number", "1"]);
  assert.equal(path.basename(args[args.indexOf("--path") + 1]).startsWith("sldl-probe-output-"), true);
  assert.deepEqual(args.slice(args.indexOf("--print"), args.indexOf("--print") + 2), ["--print", "results"]);
  assert.equal(args.includes("--user"), false);
  assert.equal(args.includes("--pass"), false);
  assert.equal(fs.existsSync(configPath), false);
  assert.equal(fs.existsSync(args[args.indexOf("--path") + 1]), false);
  assert.equal(JSON.stringify(result).includes("probe-secret"), false);
});

test("managed identity provisioning exposes only safe status and uses the profile target", async () => {
  const calls = [];
  const provider = {
    read: async (request) => {
      calls.push({ action: "read", ...request });
      return { found: false };
    },
    write: async (request) => {
      calls.push({ action: "write", profile: request.profile, target: request.target });
      assert.equal(request.credentials.password, "managed-secret");
      return { stored: true };
    }
  };
  const result = await ensureManagedSoulseekIdentity({
    cacheRoot: path.join("C:\\", "lab", "state", "managed-test", "studify-download-cache"),
    credentialProvider: provider,
    generateCredentials: () => ({ username: "managed-user", password: "managed-secret" }),
    probe: async ({ profile, credentials }) => {
      assert.equal(profile, "managed-test");
      assert.equal(credentials.password, "managed-secret");
      return { ok: true, lastErrorCode: "" };
    }
  });

  assert.deepEqual(calls.map((call) => [call.action, call.target]), [
    ["read", "Studify/Soulseek/managed-test"],
    ["write", "Studify/Soulseek/managed-test"]
  ]);
  assert.deepEqual(result, {
    ok: true,
    profile: "managed-test",
    target: "Studify/Soulseek/managed-test",
    toolState: "ready",
    identityState: "ready",
    ready: true,
    created: true,
    attempts: 1,
    lastErrorCode: ""
  });
  assert.equal(JSON.stringify(result).includes("managed-user"), false);
  assert.equal(JSON.stringify(result).includes("managed-secret"), false);
});

test("managed identity returns an explicit unsupported state after three rejected probes", async () => {
  let attempts = 0;
  const result = await ensureManagedSoulseekIdentity({
    profile: "rejected-test",
    cacheRoot: fs.mkdtempSync(path.join(os.tmpdir(), "sldl-managed-rejected-")),
    credentialProvider: {
      read: async () => ({ found: false }),
      write: async () => {
        throw new Error("write must not run");
      }
    },
    generateCredentials: () => ({ username: `rejected-${++attempts}`, password: "managed-secret" }),
    probe: async () => ({ ok: false, lastErrorCode: "soulseek_probe_rejected" })
  });

  assert.equal(attempts, 3);
  assert.equal(result.ok, false);
  assert.equal(result.identityState, "unsupported");
  assert.equal(result.lastErrorCode, "managed_identity_unsupported");
});

test("Windows Credential Manager helper round-trips and deletes a profile credential", {
  skip: process.platform !== "win32"
}, async (context) => {
  const profile = `unit-${process.pid}-${Date.now()}`;
  let storedSuccessfully = false;
  try {
    try {
      await writeSoulseekCredential({
        profile,
        credentials: { username: "credential-user", password: "credential-secret" }
      });
      storedSuccessfully = true;
    } catch (error) {
      if (/\b1312\b/.test(String(error.message || error))) {
        context.skip("Windows Credential Manager is unavailable in this non-interactive logon session (error 1312).");
        return;
      }
      throw error;
    }
    const status = await soulseekCredentialStatus({ profile });
    const stored = await readSoulseekCredential({ profile });
    assert.equal(status.found, true);
    assert.equal(status.ready, true);
    assert.equal(stored.found, true);
    assert.equal(stored.username, "credential-user");
    assert.equal(stored.password, "credential-secret");
  } finally {
    if (storedSuccessfully) {
      const removed = await deleteSoulseekCredential({ profile });
      assert.equal(removed.deleted, true);
    }
  }
  if (!storedSuccessfully) return;
  assert.equal((await soulseekCredentialStatus({ profile })).found, false);
});

test("applyAudioFilesToCache marks schema v3 songs as audio from sldl output", () => {
  const cache = buildMetadataCache({ playlist: mockPlaylist(), items: mockItems() });
  const updated = applyAudioFilesToCache(cache, {
    aaaaaaaaaaaaaaaaaaaaaa: "audio/spotify_track_aaaaaaaaaaaaaaaaaaaaaa.flac"
  });
  assert.equal(updated.songs[FIRST_TRACK].music.status, "audio");
  assert.equal(updated.songs[FIRST_TRACK].music.local, "audio/spotify_track_aaaaaaaaaaaaaaaaaaaaaa.flac");
  assert.equal(updated.songs[SECOND_TRACK].music.status, "metadata");
});

test("reconcileDownloadedMedia ignores generated samples and maps Soulseek files through canonical records", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sldl-reconcile-"));
  const cachePath = path.join(root, "studify-cache.json");
  const audioRoot = path.join(root, "audio");
  const playlistArtwork = path.join(root, "artwork", "playlists", `${PLAYLIST_ID}-cover.jpg`);
  const trackArtwork = path.join(root, "artwork", "tracks", "aaaaaaaaaaaaaaaaaaaaaa-cover.jpg");
  fs.mkdirSync(audioRoot, { recursive: true });
  fs.mkdirSync(path.dirname(playlistArtwork), { recursive: true });
  fs.mkdirSync(path.dirname(trackArtwork), { recursive: true });
  fs.writeFileSync(playlistArtwork, "playlist artwork");
  fs.writeFileSync(trackArtwork, "track artwork");
  fs.writeFileSync(path.join(audioRoot, "studify-test-v4-aaaaaaaaaaaaaaaaaaaaaa.wav"), "generated sample");
  fs.writeFileSync(path.join(audioRoot, "spotify_track_bbbbbbbbbbbbbbbbbbbbbb.flac"), "soulseek audio");

  const cache = buildMetadataCache({ playlist: mockPlaylist(), items: mockItems() });
  cache.songs[FIRST_TRACK].music = { local: "audio/missing-aaaaaaaaaaaaaaaaaaaaaa.mp3", status: "audio" };
  fs.writeFileSync(cachePath, `${JSON.stringify(cache, null, 2)}\n`, "utf8");

  const result = reconcileDownloadedMedia({ cachePath, cacheRoot: root, playlistKey: PLAYLIST_KEY });
  const persisted = JSON.parse(fs.readFileSync(cachePath, "utf8"));

  assert.equal(result.status, "reconciled");
  assert.equal(result.records.length, 2);
  assert.equal(result.mappedAudioCount, 1);
  assert.equal(result.records[0].playlistImageExists, true);
  assert.equal(result.records[0].imageExists, true);
  assert.equal(result.records[0].playlistPosition, 1);
  assert.equal(persisted.songs[FIRST_TRACK].music.status, "metadata");
  assert.equal(persisted.songs[FIRST_TRACK].music.local, "");
  assert.equal(persisted.songs[SECOND_TRACK].music.status, "audio");
  assert.equal(persisted.songs[SECOND_TRACK].music.local, "audio/spotify_track_bbbbbbbbbbbbbbbbbbbbbb.flac");
  assert.equal(persisted.playlists[PLAYLIST_KEY].image.local, `artwork/playlists/${PLAYLIST_ID}-cover.jpg`);
  assert.equal(persisted.songs[FIRST_TRACK].image.local, "artwork/tracks/aaaaaaaaaaaaaaaaaaaaaa-cover.jpg");
  assert.deepEqual(persisted.songs[SECOND_TRACK].playlists.map((playlist) => playlist.uri), [PLAYLIST_KEY]);
});

test("runSldlForCache persists finalized Desktop-root files with exact schema mapping metadata", async () => {
  const cacheRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sldl-cache-"));
  const mediaRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sldl-desktop-"));
  const cachePath = path.join(cacheRoot, "studify-cache.json");
  const csvPath = path.join(cacheRoot, "Test.csv");
  const audioPath = path.join(mediaRoot, "spotify_track_aaaaaaaaaaaaaaaaaaaaaa.flac");
  const cache = buildMetadataCache({ playlist: mockPlaylist(), items: mockItems().slice(0, 1) });
  fs.writeFileSync(cachePath, `${JSON.stringify(cache, null, 2)}\n`);
  fs.writeFileSync(csvPath, "Track URI,Track Name,Artist Name(s),Album Name,Duration (ms)\n");
  fs.writeFileSync(audioPath, "real finalized audio");

  const result = await runSldlForCache({
    cachePath,
    cacheRoot,
    mediaRoot,
    playlistKey: PLAYLIST_KEY,
    csvPath,
    dryRun: true,
    sldlBin: "sldl-test",
    credentials: { username: "test", password: "secret" },
    configOptions: { platform: "test" }
  });
  const persisted = JSON.parse(fs.readFileSync(cachePath, "utf8"));
  const music = persisted.songs[FIRST_TRACK].music;

  assert.equal(result.mediaRoot, mediaRoot);
  assert.equal(result.audioCount, 1);
  assert.equal(music.status, "audio");
  assert.equal(music.local, path.basename(audioPath));
  assert.equal(music.localRoot, mediaRoot);
  assert.equal(music.durationMs, 1);
  assert.equal(music.size, fs.statSync(audioPath).size);
  assert.equal(music.artworkIdentity, FIRST_TRACK);
  assert.equal(music.provenance.source, "soulseek-download");
  assert.equal(music.provenance.downloader, "sldl");
  assert.equal(persisted.playlists[PLAYLIST_KEY].downloadStatus, "complete");
});

test("runSldlForCache stages ordinary CSV results and publishes only canonical FLAC", async () => {
  const cacheRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sldl-base-flac-cache-"));
  const mediaRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sldl-base-flac-media-"));
  const cachePath = path.join(cacheRoot, "studify-cache.json");
  const csvPath = path.join(cacheRoot, "Test.csv");
  const cache = buildMetadataCache({ playlist: mockPlaylist(), items: mockItems().slice(0, 1) });
  fs.writeFileSync(cachePath, `${JSON.stringify(cache, null, 2)}\n`);
  fs.writeFileSync(csvPath, playlistCsv(mockItems().slice(0, 1)), "utf8");
  let sldlCount = 0;
  let converterCount = 0;
  let stagedRoot = "";

  const result = await runSldlForCache({
    cachePath,
    cacheRoot,
    mediaRoot,
    playlistKey: PLAYLIST_KEY,
    csvPath,
    sldlBin: "sldl-test",
    ffmpegBin: process.execPath,
    credentials: { username: "test", password: "secret" },
    configOptions: { platform: "test" },
    commandRunner: async (command) => {
      sldlCount += 1;
      stagedRoot = command.args[command.args.indexOf("--path") + 1];
      assert.notEqual(path.resolve(stagedRoot), path.resolve(mediaRoot));
      assert.equal(stagedRoot.startsWith(path.join(cacheRoot, "tmp") + path.sep), true);
      fs.writeFileSync(
        path.join(stagedRoot, "spotify_track_aaaaaaaaaaaaaaaaaaaaaa.mp3"),
        Buffer.alloc(128 * 1024, 0x4d)
      );
      return { ...command, returncode: 0, timedOut: false, error: "" };
    },
    capturedCommandRunner: async () => {
      throw new Error("Fallback search should not run after successful normalization.");
    },
    converterRunner: async (args) => {
      converterCount += 1;
      fs.writeFileSync(args.at(-1), Buffer.alloc(192 * 1024, 0x46));
      return { returncode: 0, timedOut: false, stdout: "", stderr: "", error: "" };
    },
    probe: (filePath) => ({
      ok: true,
      durationMs: 1,
      audioCodec: filePath.endsWith(".mp3") ? "mp3" : "flac",
      audioStreamCount: 1,
      tags: { title: "First", artist: "A", album: "One" },
      error: ""
    })
  });
  const persisted = JSON.parse(fs.readFileSync(cachePath, "utf8"));
  const music = persisted.songs[FIRST_TRACK].music;
  const canonicalPath = path.join(mediaRoot, "spotify_track_aaaaaaaaaaaaaaaaaaaaaa.flac");

  assert.equal(result.ok, true);
  assert.equal(sldlCount, 1);
  assert.equal(converterCount, 1);
  assert.equal(fs.existsSync(stagedRoot), false);
  assert.deepEqual(fs.readdirSync(mediaRoot), [path.basename(canonicalPath)]);
  assert.equal(music.local, path.basename(canonicalPath));
  assert.equal(music.localRoot, mediaRoot);
  assert.equal(music.provenance.storedFormat, "flac");
  assert.equal(music.provenance.sourceCodec, "mp3");
  assert.equal(music.provenance.transcoded, true);
});

test("mapFinalizedAudioFiles maps a newly finalized non-ID filename from exact tags without scanning at Offline time", () => {
  const mediaRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sldl-finalized-"));
  const filePath = path.join(mediaRoot, "Artist One - First.flac");
  fs.writeFileSync(filePath, "finalized Soulseek audio");
  const cache = buildMetadataCache({ playlist: mockPlaylist(), items: mockItems().slice(0, 1) });
  const result = mapFinalizedAudioFiles({
    cache,
    mediaRoot,
    trackIds: ["aaaaaaaaaaaaaaaaaaaaaa"],
    beforeSignatures: {},
    probe: () => ({
      ok: true,
      tags: { title: "First", artist: "A", album: "One" },
      durationMs: 1,
      error: ""
    })
  });
  const mapping = result.mappings.aaaaaaaaaaaaaaaaaaaaaa;

  assert.equal(result.ambiguousSongUris.length, 0);
  assert.equal(mapping.local, path.basename(filePath));
  assert.equal(mapping.localRoot, mediaRoot);
  assert.equal(mapping.durationMs, 1);
  assert.equal(mapping.provenance.source, "soulseek-download");
  assert.equal(mapping.provenance.method, "exact-title-artist");
});

const CLASSICAL_TRACK_ID = "2MSgFefjK0T7Iwjvr3OKqV";
const CLASSICAL_TRACK_URI = `spotify:track:${CLASSICAL_TRACK_ID}`;
const CLASSICAL_TITLE = "Chopin: Nocturne No. 20 in C-Sharp Minor, Op. Posth.";

function classicalPlaylistFixture() {
  return {
    id: PLAYLIST_ID,
    uri: PLAYLIST_KEY,
    name: "Test",
    owner: { display_name: "William" },
    images: []
  };
}

function classicalItemsFixture() {
  return [{
    track: {
      type: "track",
      id: CLASSICAL_TRACK_ID,
      uri: CLASSICAL_TRACK_URI,
      name: CLASSICAL_TITLE,
      artists: [
        { name: "Frédéric Chopin" },
        { name: "Mikhail Pletnev" }
      ],
      album: { name: "Chopin: Piano Works", images: [] },
      duration_ms: 266000
    }
  }];
}

test("qualified fallback accepts performer-only tags but rejects an unrelated performer", () => {
  const song = buildMetadataCache({
    playlist: classicalPlaylistFixture(),
    items: classicalItemsFixture()
  }).songs[CLASSICAL_TRACK_URI];
  const baseProbe = {
    ok: true,
    durationMs: 266000,
    audioCodec: "flac",
    audioStreamCount: 1,
    tags: {
      title: CLASSICAL_TITLE,
      album: "Chopin: Piano Works"
    },
    error: ""
  };

  assert.deepEqual(
    qualifiedCandidateAudioValidation(song, {
      ...baseProbe,
      tags: { ...baseProbe.tags, artist: "Mikhail Pletnev" }
    }),
    { ok: true, durationMs: 266000 }
  );
  assert.deepEqual(
    qualifiedCandidateAudioValidation(song, {
      ...baseProbe,
      tags: {
        ...baseProbe.tags,
        artist: "Unrelated Pianist",
        composer: "FrÃ©dÃ©ric Chopin"
      }
    }),
    { ok: false, reason: "downloaded_artist_mismatch" }
  );
});

function sldlCandidate({
  username,
  performer,
  length,
  size,
  bitrate = 320,
  uploadSpeed = 10,
  hasFreeUploadSlot = true
}) {
  return {
    User: {
      Username: username,
      UploadSpeed: uploadSpeed,
      HasFreeUploadSlot: hasFreeUploadSlot
    },
    File: {
      Length: length,
      Filename: [
        "Classical",
        "Frédéric Chopin",
        `${performer} - Chopin Nocturne No 20 in C Sharp Minor Op Posth.mp3`
      ].join("\\"),
      Size: size,
      Bitrate: bitrate,
      SampleRate: 44100
    }
  };
}

test("runSldlForCache validates a staged classical fallback before canonical promotion and is idempotent", async () => {
  const cacheRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sldl-validated-fallback-cache-"));
  const mediaRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sldl-validated-fallback-media-"));
  const cachePath = path.join(cacheRoot, "studify-cache.json");
  const csvPath = path.join(cacheRoot, "Test.csv");
  const cache = buildMetadataCache({
    playlist: classicalPlaylistFixture(),
    items: classicalItemsFixture()
  });
  const originalCsv = playlistCsv(classicalItemsFixture());
  fs.writeFileSync(cachePath, `${JSON.stringify(cache, null, 2)}\n`, "utf8");
  fs.writeFileSync(csvPath, originalCsv, "utf8");

  const wrongCloserCandidate = sldlCandidate({
    username: "wrong-performer-peer",
    performer: "Alice Sara Ott",
    length: 266,
    size: 160 * 1024,
    uploadSpeed: 50
  });
  const correctCandidate = sldlCandidate({
    username: "validated-pletnev-peer",
    performer: "Mikhail Pletnev",
    length: 259,
    size: 192 * 1024,
    uploadSpeed: 5
  });
  const baseCommands = [];
  const directCommands = [];
  const converterCommands = [];
  const searchCalls = [];
  const searchOptions = [];
  const stageRoots = [];
  const configPaths = new Set();
  const progress = [];

  const commandRunner = async (command, options = {}) => {
    const configIndex = command.args.indexOf("--config");
    if (configIndex >= 0) {
      const configPath = command.args[configIndex + 1];
      configPaths.add(configPath);
      assert.equal(fs.existsSync(configPath), true);
    }

    if (command.mode !== "candidate-direct") {
      baseCommands.push(command);
      assert.ok(command.args.includes("--desperate"));
      assert.equal(command.args.includes("--artist-maybe-wrong"), false);
      return { ...command, returncode: 0, timedOut: false, error: "" };
    }

    directCommands.push(command);
    const directLink = command.args[1];
    assert.match(directLink, /^slsk:\/\/validated-pletnev-peer\//);
    assert.doesNotMatch(directLink, /wrong-performer-peer/);
    assert.equal(command.args.includes("--artist-maybe-wrong"), false);
    assert.equal(command.args[command.args.indexOf("--connect-timeout") + 1], "20000");
    assert.equal(command.args[command.args.indexOf("--max-stale-time") + 1], "30000");
    assert.equal(options.timeoutMs, 180000);
    assert.ok(Array.isArray(options.redactions));
    assert.ok(options.redactions.includes("validated-pletnev-peer"));
    assert.ok(options.redactions.includes(correctCandidate.File.Filename));
    assert.ok(options.redactions.includes(directLink));

    const stageRoot = command.args[command.args.indexOf("--path") + 1];
    stageRoots.push(stageRoot);
    assert.equal(fs.existsSync(stageRoot), true);
    fs.writeFileSync(
      path.join(stageRoot, `spotify_track_${CLASSICAL_TRACK_ID}.mp3`),
      Buffer.alloc(correctCandidate.File.Size, 0x4d)
    );
    return { ...command, returncode: 0, timedOut: false, error: "" };
  };

  const capturedCommandRunner = async (args, options = {}) => {
    searchCalls.push(args);
    searchOptions.push(options);
    const configPath = args[args.indexOf("--config") + 1];
    configPaths.add(configPath);
    assert.equal(fs.existsSync(configPath), true);
    assert.deepEqual(args.slice(args.indexOf("--print"), args.indexOf("--print") + 2), ["--print", "json-all"]);
    assert.equal(args.includes("--artist-maybe-wrong"), false);
    assert.equal(args.includes("--desperate"), false);
    assert.equal(args[args.indexOf("--input-type") + 1], "string");
    assert.equal(args[1], `title=${CLASSICAL_TITLE}`);
    assert.equal(args[args.indexOf("--number") + 1], "1");
    assert.equal(args[args.indexOf("--search-timeout") + 1], "15000");
    assert.equal(args[args.indexOf("--connect-timeout") + 1], "20000");
    assert.equal(options.timeoutMs, 85000);
    const searchOutput = args[args.indexOf("--path") + 1];
    assert.equal(fs.existsSync(searchOutput), true);
    return {
      args,
      stdout: JSON.stringify([wrongCloserCandidate, correctCandidate]),
      stderr: "",
      returncode: 0,
      timedOut: false,
      error: ""
    };
  };

  const converterRunner = async (args) => {
    converterCommands.push(args);
    assert.equal(args[0], process.execPath);
    assert.deepEqual(args.slice(args.indexOf("-c:a"), args.indexOf("-c:a") + 2), ["-c:a", "flac"]);
    fs.writeFileSync(args.at(-1), Buffer.alloc(96 * 1024, 0x46));
    return { returncode: 0, timedOut: false, stdout: "", stderr: "", error: "" };
  };

  const probe = (filePath) => {
    const isStagedSource = stageRoots.some((root) => filePath.startsWith(root + path.sep));
    return {
      ok: true,
      durationMs: 259000,
      audioCodec: isStagedSource ? "mp3" : "flac",
      audioStreamCount: 1,
      tags: {
        title: CLASSICAL_TITLE,
        artist: "FrÃ©dÃ©ric Chopin; Mikhail Pletnev",
        album: "Chopin: Piano Works"
      },
      error: ""
    };
  };

  const first = await runSldlForCache({
    cachePath,
    cacheRoot,
    mediaRoot,
    playlistKey: PLAYLIST_KEY,
    csvPath,
    sldlBin: "sldl-test",
    credentials: { username: "fallback-user", password: "fallback-secret" },
    configOptions: { platform: "test" },
    commandRunner,
    capturedCommandRunner,
    converterRunner,
    ffmpegBin: process.execPath,
    probe,
    onProgress: (state) => progress.push(state)
  });
  const persisted = JSON.parse(fs.readFileSync(cachePath, "utf8"));
  const music = persisted.songs[CLASSICAL_TRACK_URI].music;
  const canonicalPath = path.join(mediaRoot, `spotify_track_${CLASSICAL_TRACK_ID}.flac`);
  const searchResult = first.commandResults.find((entry) => entry.mode === "candidate-search");
  const directResult = first.commandResults.find((entry) => entry.mode === "candidate-direct");

  assert.equal(first.ok, true);
  assert.equal(first.audioCount, 1);
  assert.deepEqual(first.missingAfterDownload, []);
  assert.deepEqual(first.fallbackReasons, {});
  assert.equal(baseCommands.length, 0);
  assert.equal(searchCalls.length, 1);
  assert.equal(searchOptions.length, 1);
  assert.equal(directCommands.length, 1);
  assert.equal(converterCommands.length, 1);
  assert.equal(searchResult.candidateCount, 2);
  assert.equal(searchResult.qualifiedCount, 1);
  assert.equal(directResult.args[1], "<soulseek-result>");
  assert.equal(JSON.stringify(first).includes("slsk://"), false);
  assert.equal(JSON.stringify(first).includes("validated-pletnev-peer"), false);
  assert.equal(JSON.stringify(first).includes(correctCandidate.File.Filename), false);
  assert.equal(first.commands.flat().includes("--artist-maybe-wrong"), false);
  assert.equal(fs.existsSync(canonicalPath), true);
  assert.equal(fs.statSync(canonicalPath).size, 96 * 1024);
  assert.equal(music.status, "audio");
  assert.equal(music.local, path.basename(canonicalPath));
  assert.equal(music.localRoot, mediaRoot);
  assert.equal(music.durationMs, 259000);
  assert.equal(music.artworkIdentity, CLASSICAL_TRACK_URI);
  assert.equal(music.provenance.source, "soulseek-download");
  assert.equal(music.provenance.downloader, "sldl");
  assert.equal(music.provenance.method, "validated-search-fallback");
  assert.equal(music.provenance.sourceFormat, "mp3");
  assert.equal(music.provenance.sourceCodec, "mp3");
  assert.equal(music.provenance.storedFormat, "flac");
  assert.equal(music.provenance.outputCodec, "flac");
  assert.equal(music.provenance.transcoded, true);
  assert.equal(music.provenance.transcodedFromLossy, true);
  assert.equal(music.provenance.converter, "ffmpeg");
  assert.equal(persisted.playlists[PLAYLIST_KEY].downloadStatus, "complete");
  assert.ok(progress.includes("searching"));
  assert.ok(progress.includes("downloading"));
  assert.ok(progress.includes("converting"));
  assert.ok(progress.includes("mapping"));
  assert.equal(fs.readFileSync(csvPath, "utf8"), originalCsv);
  assert.ok(stageRoots.every((root) => !fs.existsSync(root)));
  assert.ok(Array.from(configPaths).every((configPath) => !fs.existsSync(configPath)));
  assert.deepEqual(
    fs.readdirSync(path.join(cacheRoot, "tmp")).filter((name) => (
      name.startsWith("sldl-search-") ||
      name.startsWith("sldl-stage-") ||
      name.startsWith("sldl-base-") ||
      name.startsWith("sldl-missing-") ||
      name.startsWith("sldl-credentials-")
    )),
    []
  );
  const logs = [
    first.stdoutLog,
    first.stderrLog
  ].map((logPath) => fs.existsSync(logPath) ? fs.readFileSync(logPath, "utf8") : "").join("\n");
  assert.equal(logs.includes("slsk://"), false);
  assert.equal(logs.includes("validated-pletnev-peer"), false);
  assert.equal(logs.includes(correctCandidate.File.Filename), false);

  const callCounts = {
    base: baseCommands.length,
    search: searchCalls.length,
    direct: directCommands.length,
    converter: converterCommands.length
  };
  const second = await runSldlForCache({
    cachePath,
    cacheRoot,
    mediaRoot,
    playlistKey: PLAYLIST_KEY,
    csvPath,
    sldlBin: "sldl-test",
    credentials: { username: "fallback-user", password: "fallback-secret" },
    configOptions: { platform: "test" },
    commandRunner,
    capturedCommandRunner,
    converterRunner,
    ffmpegBin: process.execPath,
    probe
  });

  assert.equal(second.ok, true);
  assert.equal(second.alreadyDownloadedCount, 1);
  assert.equal(second.requestedDownloadCount, 0);
  assert.equal(second.audioCount, 1);
  assert.equal(second.commandResults.length, 0);
  assert.deepEqual(
    {
      base: baseCommands.length,
      search: searchCalls.length,
      direct: directCommands.length,
      converter: converterCommands.length
    },
    callCounts
  );
  assert.equal(fs.statSync(canonicalPath).size, 96 * 1024);
});

test("runSldlForCache fails closed for malformed or unqualified fallback results", async () => {
  const wrongPerformer = sldlCandidate({
    username: "wrong-only-peer",
    performer: "Alice Sara Ott",
    length: 266,
    size: 160 * 1024
  });
  const scenarios = [
    { name: "malformed", stdout: "login noise\n[{not valid json}]\n" },
    { name: "wrong-performer", stdout: JSON.stringify([wrongPerformer]) }
  ];

  for (const scenario of scenarios) {
    const cacheRoot = fs.mkdtempSync(path.join(os.tmpdir(), `sldl-fallback-${scenario.name}-cache-`));
    const mediaRoot = fs.mkdtempSync(path.join(os.tmpdir(), `sldl-fallback-${scenario.name}-media-`));
    const cachePath = path.join(cacheRoot, "studify-cache.json");
    const csvPath = path.join(cacheRoot, "Test.csv");
    const cache = buildMetadataCache({
      playlist: classicalPlaylistFixture(),
      items: classicalItemsFixture()
    });
    fs.writeFileSync(cachePath, `${JSON.stringify(cache, null, 2)}\n`, "utf8");
    fs.writeFileSync(csvPath, playlistCsv(classicalItemsFixture()), "utf8");
    const observedArgs = [];
    let directCalls = 0;
    let probeCalls = 0;

    const result = await runSldlForCache({
      cachePath,
      cacheRoot,
      mediaRoot,
      playlistKey: PLAYLIST_KEY,
      csvPath,
      sldlBin: "sldl-test",
      credentials: { username: "closed-user", password: "closed-secret" },
      configOptions: { platform: "test" },
      commandRunner: async (command) => {
        observedArgs.push(command.args);
        if (command.mode === "candidate-direct") directCalls += 1;
        return { ...command, returncode: 0, timedOut: false, error: "" };
      },
      capturedCommandRunner: async (args) => {
        observedArgs.push(args);
        return {
          args,
          stdout: scenario.stdout,
          stderr: "",
          returncode: 0,
          timedOut: false,
          error: ""
        };
      },
      probe: () => {
        probeCalls += 1;
        throw new Error("fail-closed fallback must not probe absent media");
      }
    });
    const persisted = JSON.parse(fs.readFileSync(cachePath, "utf8"));
    const searchResult = result.commandResults.find((entry) => entry.mode === "candidate-search");

    assert.equal(result.ok, false, scenario.name);
    assert.deepEqual(result.missingAfterDownload, [CLASSICAL_TRACK_ID], scenario.name);
    assert.equal(result.fallbackReasons[CLASSICAL_TRACK_ID], "no_validated_candidate", scenario.name);
    assert.equal(searchResult.qualifiedCount, 0, scenario.name);
    assert.equal(directCalls, 0, scenario.name);
    assert.equal(probeCalls, 0, scenario.name);
    const printedSearchArgs = observedArgs.find((args) => args.includes("--print"));
    assert.equal(printedSearchArgs.includes("--artist-maybe-wrong"), false, scenario.name);
    assert.equal(printedSearchArgs.includes("--desperate"), false, scenario.name);
    assert.equal(printedSearchArgs[printedSearchArgs.indexOf("--input-type") + 1], "string", scenario.name);
    assert.equal(
      observedArgs.filter((args) => !args.includes("--print")).flat().includes("--artist-maybe-wrong"),
      false,
      scenario.name
    );
    assert.equal(persisted.songs[CLASSICAL_TRACK_URI].music.status, "metadata", scenario.name);
    assert.equal(persisted.songs[CLASSICAL_TRACK_URI].music.local, "", scenario.name);
    assert.equal(persisted.playlists[PLAYLIST_KEY].downloadStatus, "metadata-only", scenario.name);
    assert.deepEqual(fs.readdirSync(mediaRoot), [], scenario.name);
    assert.deepEqual(
      fs.readdirSync(path.join(cacheRoot, "tmp")).filter((name) => (
        name.startsWith("sldl-search-") ||
        name.startsWith("sldl-stage-") ||
        name.startsWith("sldl-missing-") ||
        name.startsWith("sldl-credentials-")
      )),
      [],
      scenario.name
    );
  }
});

test("mapFinalizedAudioFiles quarantines an invalid changed canonical file and preserves measured duration for a valid one", () => {
  const mediaRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sldl-canonical-validation-"));
  const items = mockItems();
  items[0].track.duration_ms = 100000;
  items[1].track.duration_ms = 200000;
  const cache = buildMetadataCache({ playlist: mockPlaylist(), items });
  const rejectedPath = path.join(mediaRoot, "spotify_track_aaaaaaaaaaaaaaaaaaaaaa.mp3");
  const acceptedPath = path.join(mediaRoot, "spotify_track_bbbbbbbbbbbbbbbbbbbbbb.mp3");
  fs.writeFileSync(rejectedPath, "initial rejected candidate", "utf8");
  fs.writeFileSync(acceptedPath, "initial accepted candidate", "utf8");
  const beforeSignatures = audioFileSignatures(mediaRoot);
  fs.appendFileSync(rejectedPath, " changed", "utf8");
  fs.appendFileSync(acceptedPath, " changed", "utf8");

  const result = mapFinalizedAudioFiles({
    cache,
    mediaRoot,
    trackIds: [
      "aaaaaaaaaaaaaaaaaaaaaa",
      "bbbbbbbbbbbbbbbbbbbbbb"
    ],
    beforeSignatures,
    probe: (filePath) => {
      if (path.resolve(filePath) === path.resolve(rejectedPath)) {
        return {
          ok: true,
          durationMs: 150000,
          tags: { title: "First", artist: "A", album: "One" },
          error: ""
        };
      }
      return {
        ok: true,
        durationMs: 198500,
        tags: { title: "Second", artist: "B", album: "Two" },
        error: ""
      };
    }
  });

  assert.equal(result.mappings.aaaaaaaaaaaaaaaaaaaaaa, undefined);
  assert.equal(result.rejectedCanonicalFiles.length, 1);
  assert.equal(result.rejectedCanonicalFiles[0].songUri, FIRST_TRACK);
  assert.equal(result.rejectedCanonicalFiles[0].reason, "downloaded_duration_mismatch");
  assert.match(result.rejectedCanonicalFiles[0].quarantinedPath, /\.studify-rejected$/);
  assert.equal(fs.existsSync(rejectedPath), false);
  assert.equal(fs.existsSync(result.rejectedCanonicalFiles[0].quarantinedPath), true);

  const accepted = result.mappings.bbbbbbbbbbbbbbbbbbbbbb;
  assert.ok(accepted);
  assert.equal(fs.existsSync(acceptedPath), true);
  assert.equal(accepted.local, path.basename(acceptedPath));
  assert.equal(accepted.localRoot, mediaRoot);
  assert.equal(accepted.durationMs, 198500);
  assert.equal(accepted.duration, 198.5);
  assert.notEqual(accepted.durationMs, cache.songs[SECOND_TRACK].lengthMs);
  assert.equal(accepted.provenance.method, "canonical-track-id-validated");
});
