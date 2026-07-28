const assert = require("assert");
const test = require("node:test");
const {
  candidateTransferTimeoutMs,
  directSoulseekLink,
  parseSldlJsonCandidates,
  qualifyCandidate,
  rankSoulseekCandidates,
  validateDownloadedCandidate
} = require("../src/soulseek-search");

const PLETNEV_SONG = {
  uri: "spotify:track:2MSgFefjK0T7Iwjvr3OKqV",
  name: "Chopin: Nocturne No. 20 in C-Sharp Minor, Op. Posth.",
  authors: ["Frédéric Chopin", "Mikhail Pletnev"],
  album: "Chopin: Piano Sonata No. 2, Nocturnes, Barcarolle & Scherzo",
  lengthMs: 266200
};

function candidate({
  username = "classical-peer",
  filename = "Classical Essentials\\Chopin: Nocturne No. 20 in C-Sharp Minor, Op. Posth. - Mikhail Pletnev.mp3",
  length = 259,
  size = 10_240_000,
  bitrate = 320,
  uploadSpeed = 8,
  freeSlot = true
} = {}) {
  return {
    User: {
      Username: username,
      UploadSpeed: uploadSpeed,
      HasFreeUploadSlot: freeSlot
    },
    File: {
      Filename: filename,
      Length: length,
      Size: size,
      Bitrate: bitrate,
      SampleRate: 44100,
      BitDepth: 16
    }
  };
}

test("accepts the live-shaped Pletnev candidate despite its seven-second advertised duration delta", () => {
  const result = qualifyCandidate(PLETNEV_SONG, candidate());

  assert.equal(result.ok, true);
  assert.equal(result.candidate.username, "classical-peer");
  assert.equal(result.candidate.extension, ".mp3");
  assert.equal(result.candidate.lengthSeconds, 259);
  assert.ok(result.candidate.durationDelta > 7);
  assert.ok(result.candidate.durationDelta < 8);
  assert.equal(result.candidate.titleRecall, 1);
});

test("rejects duration-compatible candidates from the wrong pianist", () => {
  const wrongPerformers = [
    candidate({
      username: "arrau-peer",
      filename: "Chopin\\Nocturne No. 20 in C-Sharp Minor, Op. Posth. - Claudio Arrau.mp3",
      length: 266
    }),
    candidate({
      username: "tipo-peer",
      filename: "Chopin\\Nocturne No. 20 in C-Sharp Minor, Op. Posth. - Maria Tipo.mp3",
      length: 265
    })
  ];

  const ranking = rankSoulseekCandidates(PLETNEV_SONG, wrongPerformers);

  assert.equal(ranking.selected, null);
  assert.equal(ranking.qualified.length, 0);
  assert.equal(ranking.candidateCount, 2);
  assert.deepEqual(ranking.rejected, [
    { reason: "artist_mismatch" },
    { reason: "artist_mismatch" }
  ]);
});

test("rejects wrong work numbers and unexpected live or arrangement variants", () => {
  const wrongNumber = qualifyCandidate(PLETNEV_SONG, candidate({
    filename: "Chopin\\Nocturne No. 19 in C-Sharp Minor, Op. Posth. - Mikhail Pletnev.mp3"
  }));
  const live = qualifyCandidate(PLETNEV_SONG, candidate({
    filename: "Chopin\\Nocturne No. 20 in C-Sharp Minor, Op. Posth. - Mikhail Pletnev (Live).mp3"
  }));
  const arrangement = qualifyCandidate(PLETNEV_SONG, candidate({
    filename: "Chopin\\Nocturne No. 20 in C-Sharp Minor, Op. Posth. - Mikhail Pletnev Arrangement.mp3"
  }));

  assert.equal(wrongNumber.ok, false);
  assert.equal(wrongNumber.reason, "title_number_mismatch");
  assert.equal(live.ok, false);
  assert.equal(live.reason, "unexpected_live");
  assert.equal(arrangement.ok, false);
  assert.equal(arrangement.reason, "unexpected_arrangement");
});

test("ranks equally qualified mirrors deterministically independent of input order", () => {
  const alpha = candidate({ username: "alpha-peer" });
  const zeta = candidate({ username: "zeta-peer" });

  const forward = rankSoulseekCandidates(PLETNEV_SONG, [zeta, alpha]);
  const reversed = rankSoulseekCandidates(PLETNEV_SONG, [alpha, zeta]);

  assert.equal(forward.selected.username, "alpha-peer");
  assert.equal(reversed.selected.username, "alpha-peer");
  assert.deepEqual(
    forward.qualified.map((entry) => entry.username),
    reversed.qualified.map((entry) => entry.username)
  );
});

test("prefers an equivalent FLAC source while retaining lossy fallbacks", () => {
  const mp3 = candidate({
    username: "mp3-peer",
    filename: "Classical Essentials\\Chopin: Nocturne No. 20 in C-Sharp Minor, Op. Posth. - Mikhail Pletnev.mp3",
    bitrate: 320
  });
  const flac = candidate({
    username: "flac-peer",
    filename: "Classical Essentials\\Chopin: Nocturne No. 20 in C-Sharp Minor, Op. Posth. - Mikhail Pletnev.flac",
    bitrate: 0
  });

  const ranking = rankSoulseekCandidates(PLETNEV_SONG, [mp3, flac]);

  assert.equal(ranking.qualified.length, 2);
  assert.equal(ranking.selected.extension, ".flac");
  assert.equal(ranking.selected.username, "flac-peer");
});

test("parses official json-all candidates when sldl prefixes diagnostic output", () => {
  const raw = [candidate()];
  const output = [
    "\u001b[36mSearching Soulseek network...\u001b[0m",
    "Search completed with 1 result",
    JSON.stringify(raw),
    "Finished"
  ].join("\r\n");

  assert.deepEqual(parseSldlJsonCandidates(output), raw);
});

test("builds an encoded direct Soulseek link without invoking a shell", () => {
  assert.equal(
    directSoulseekLink({
      username: "mikhail user+1",
      filename: "Classical Essentials\\Chopin Nocturne #20.mp3"
    }),
    "slsk://mikhail%20user%2B1/Classical%20Essentials/Chopin%20Nocturne%20%2320.mp3"
  );
});

test("bounds a direct peer transfer by candidate size and configured liveness windows", () => {
  assert.equal(candidateTransferTimeoutMs({ size: 192 * 1024 }), 180000);
  assert.equal(candidateTransferTimeoutMs({ size: 6_278_107 }), 297000);
  assert.equal(candidateTransferTimeoutMs({ size: 64 * 1024 * 1024 }), 600000);
  assert.equal(candidateTransferTimeoutMs({ size: 6_278_107 }, {
    connectTimeoutMs: 10000,
    maxStaleTimeMs: 15000
  }), 252000);
});

test("validates a staged download against size, expected duration, candidate duration, and title", () => {
  const qualified = qualifyCandidate(PLETNEV_SONG, candidate()).candidate;
  const filePath = "C:\\staging\\candidate.mp3";
  const valid = validateDownloadedCandidate({
    song: PLETNEV_SONG,
    candidate: qualified,
    filePath,
    stat: { size: qualified.size },
    probe: {
      ok: true,
      durationMs: 259400,
      tags: { title: PLETNEV_SONG.name }
    }
  });

  assert.deepEqual(valid, {
    ok: true,
    durationMs: 259400,
    extension: ".mp3"
  });

  assert.equal(validateDownloadedCandidate({
    song: PLETNEV_SONG,
    candidate: qualified,
    filePath,
    stat: { size: qualified.size - 1 },
    probe: { ok: true, durationMs: 259400, tags: { title: PLETNEV_SONG.name } }
  }).reason, "downloaded_size_mismatch");

  assert.equal(validateDownloadedCandidate({
    song: PLETNEV_SONG,
    candidate: qualified,
    filePath,
    stat: { size: qualified.size },
    probe: { ok: true, durationMs: 240000, tags: { title: PLETNEV_SONG.name } }
  }).reason, "downloaded_duration_mismatch");

  assert.equal(validateDownloadedCandidate({
    song: PLETNEV_SONG,
    candidate: qualified,
    filePath,
    stat: { size: qualified.size },
    probe: { ok: true, durationMs: 266000, tags: { title: PLETNEV_SONG.name } }
  }).reason, "downloaded_candidate_duration_mismatch");

  assert.equal(validateDownloadedCandidate({
    song: PLETNEV_SONG,
    candidate: qualified,
    filePath,
    stat: { size: qualified.size },
    probe: { ok: true, durationMs: 259400, tags: { title: "Nocturne by Maria Tipo" } }
  }).reason, "downloaded_title_mismatch");
});
