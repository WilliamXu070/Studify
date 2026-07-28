const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const test = require("node:test");

const {
  buildFfmpegArgs,
  normalizeToCanonicalFlac
} = require("../src/flac-normalizer");

const TRACK_ID = "aaaaaaaaaaaaaaaaaaaaaa";
const SONG = {
  uri: `spotify:track:${TRACK_ID}`,
  name: "First",
  authors: ["A"],
  album: "One",
  lengthMs: 180000
};

function fixture(extension = ".mp3") {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "studify-flac-normalizer-"));
  const sourceRoot = path.join(root, "stage");
  const mediaRoot = path.join(root, "media");
  const sourcePath = path.join(sourceRoot, `download${extension}`);
  fs.mkdirSync(sourceRoot, { recursive: true });
  fs.mkdirSync(mediaRoot, { recursive: true });
  fs.writeFileSync(sourcePath, Buffer.from(`genuine-source-${extension}`));
  return { root, sourceRoot, mediaRoot, sourcePath };
}

function validation(mediaProbe) {
  return mediaProbe && mediaProbe.ok && Math.abs(Number(mediaProbe.durationMs) - SONG.lengthMs) <= 1000
    ? { ok: true, durationMs: Number(mediaProbe.durationMs) }
    : { ok: false, reason: "downloaded_duration_mismatch" };
}

test("transcodes a staged lossy source to one canonical FLAC before publication", async () => {
  const paths = fixture(".mp3");
  let invocationCount = 0;
  let outputPath = "";
  const result = await normalizeToCanonicalFlac({
    ...paths,
    trackId: TRACK_ID,
    song: SONG,
    ffmpegBin: process.execPath,
    commandRunner: async (args) => {
      invocationCount += 1;
      outputPath = args.at(-1);
      assert.equal(args[0], process.execPath);
      assert.deepEqual(args.slice(args.indexOf("-c:a"), args.indexOf("-c:a") + 2), ["-c:a", "flac"]);
      assert.ok(args.includes(`spotify_track_id=${TRACK_ID}`));
      assert.ok(args.includes(`comment=spotify:track:${TRACK_ID}`));
      fs.writeFileSync(outputPath, Buffer.from("validated-flac-output"));
      return { returncode: 0, timedOut: false, stdout: "", stderr: "", error: "" };
    },
    probe: (filePath) => ({
      ok: true,
      durationMs: SONG.lengthMs,
      audioCodec: filePath === paths.sourcePath ? "mp3" : "flac",
      audioStreamCount: 1,
      tags: { title: SONG.name, artist: SONG.authors[0], album: SONG.album },
      error: ""
    }),
    validateProbe: validation
  });

  const destination = path.join(paths.mediaRoot, `spotify_track_${TRACK_ID}.flac`);
  assert.equal(invocationCount, 1);
  assert.equal(result.ok, true);
  assert.equal(result.destinationPath, destination);
  assert.equal(result.sourceCodec, "mp3");
  assert.equal(result.outputCodec, "flac");
  assert.equal(result.transcoded, true);
  assert.equal(result.transcodedFromLossy, true);
  assert.equal(fs.existsSync(paths.sourcePath), true);
  assert.equal(fs.existsSync(destination), true);
  assert.equal(fs.existsSync(outputPath), false);
  assert.deepEqual(fs.readdirSync(paths.mediaRoot), [`spotify_track_${TRACK_ID}.flac`]);
});

test("promotes an already-FLAC staged source without recompressing it", async () => {
  const paths = fixture(".flac");
  const sourceBytes = fs.readFileSync(paths.sourcePath);
  let invocationCount = 0;
  const result = await normalizeToCanonicalFlac({
    ...paths,
    trackId: TRACK_ID,
    song: SONG,
    commandRunner: async () => {
      invocationCount += 1;
      return { returncode: 0, timedOut: false };
    },
    probe: () => ({
      ok: true,
      durationMs: SONG.lengthMs,
      audioCodec: "flac",
      audioStreamCount: 1,
      tags: { title: SONG.name, artist: SONG.authors[0] },
      error: ""
    }),
    validateProbe: validation
  });

  assert.equal(invocationCount, 0);
  assert.equal(result.transcoded, false);
  assert.equal(result.transcodedFromLossy, false);
  assert.deepEqual(fs.readFileSync(result.destinationPath), sourceBytes);
  assert.equal(result.sourceSha256, result.outputSha256);
});

test("fails closed on timeout or non-FLAC output and removes every partial", async () => {
  for (const failure of ["timeout", "wrong-codec"]) {
    const paths = fixture(".mp3");
    let partialPath = "";
    await assert.rejects(
      normalizeToCanonicalFlac({
        ...paths,
        trackId: TRACK_ID,
        song: SONG,
        ffmpegBin: process.execPath,
        commandRunner: async (args) => {
          partialPath = args.at(-1);
          fs.writeFileSync(partialPath, Buffer.from("invalid-output"));
          return {
            returncode: failure === "timeout" ? -1 : 0,
            timedOut: failure === "timeout",
            stdout: "",
            stderr: "",
            error: ""
          };
        },
        probe: (filePath) => ({
          ok: true,
          durationMs: SONG.lengthMs,
          audioCodec: filePath === paths.sourcePath
            ? "mp3"
            : failure === "wrong-codec" ? "aac" : "flac",
          audioStreamCount: 1,
          tags: { title: SONG.name, artist: SONG.authors[0] },
          error: ""
        }),
        validateProbe: validation
      }),
      (error) => error.code === (
        failure === "timeout"
          ? "flac_conversion_timeout"
          : "flac_conversion_codec_mismatch"
      )
    );
    assert.equal(fs.existsSync(paths.sourcePath), true);
    assert.equal(fs.existsSync(partialPath), false);
    assert.deepEqual(fs.readdirSync(paths.mediaRoot), []);
  }
});

test("reuses a valid canonical FLAC without invoking the converter", async () => {
  const paths = fixture(".mp3");
  const destination = path.join(paths.mediaRoot, `spotify_track_${TRACK_ID}.flac`);
  fs.writeFileSync(destination, Buffer.from("existing-validated-flac"));
  let invocationCount = 0;
  const result = await normalizeToCanonicalFlac({
    ...paths,
    trackId: TRACK_ID,
    song: SONG,
    commandRunner: async () => {
      invocationCount += 1;
      return { returncode: 0, timedOut: false };
    },
    probe: (filePath) => ({
      ok: true,
      durationMs: SONG.lengthMs,
      audioCodec: filePath === paths.sourcePath ? "mp3" : "flac",
      audioStreamCount: 1,
      tags: { title: SONG.name, artist: SONG.authors[0] },
      error: ""
    }),
    validateProbe: validation
  });

  assert.equal(result.reused, true);
  assert.equal(invocationCount, 0);
  assert.equal(fs.readFileSync(destination, "utf8"), "existing-validated-flac");
});

test("rejects sources outside the bounded staging root", async () => {
  const paths = fixture(".mp3");
  await assert.rejects(
    normalizeToCanonicalFlac({
      ...paths,
      sourceRoot: path.join(paths.root, "other-stage"),
      trackId: TRACK_ID,
      song: SONG
    }),
    (error) => error.code === "flac_conversion_source_outside_staging"
  );
});

test("buildFfmpegArgs uses argv boundaries and a non-interactive FLAC encoder", () => {
  const args = buildFfmpegArgs({
    ffmpegBin: "C:\\tools\\ffmpeg.exe",
    sourcePath: "C:\\stage\\artist & title.mp3",
    outputPath: "C:\\media\\.partial",
    song: SONG,
    trackId: TRACK_ID
  });
  assert.equal(args[0], "C:\\tools\\ffmpeg.exe");
  assert.equal(args[args.indexOf("-i") + 1], "C:\\stage\\artist & title.mp3");
  assert.equal(args.at(-1), "C:\\media\\.partial");
  assert.ok(args.includes("-nostdin"));
  assert.ok(args.includes("-map_metadata"));
  assert.ok(args.includes("-compression_level"));
});
