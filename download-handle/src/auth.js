const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");

const CLIENT_ID = "d99b082b01d74d61a100c9a0e056380b";
const SCOPE = "playlist-read-private playlist-read-collaborative user-library-read";
const AUTHORIZE_URL = "https://accounts.spotify.com/authorize";
const TOKEN_URL = "https://accounts.spotify.com/api/token";

const authRoot = path.join(__dirname, "..", ".auth");
const tokenPath = path.join(authRoot, "token.json");
const statePath = path.join(authRoot, "state.json");

function ensureAuthRoot() {
  fs.mkdirSync(authRoot, { recursive: true });
}

function base64Url(buffer) {
  return Buffer.from(buffer)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function createVerifier() {
  return base64Url(crypto.randomBytes(64)).slice(0, 96);
}

function createChallenge(verifier) {
  return base64Url(crypto.createHash("sha256").update(verifier).digest());
}

function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (_) {
    return null;
  }
}

function writeJson(filePath, value) {
  ensureAuthRoot();
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function originFor(port, host) {
  const hostname = host || "::1";
  const bracketed = hostname.includes(":") && !hostname.startsWith("[") ? `[${hostname}]` : hostname;
  return `http://${bracketed}:${port}`;
}

function redirectUri(port, host) {
  return originFor(port, host);
}

function createAuthUrl(port, host) {
  const verifier = createVerifier();
  const state = base64Url(crypto.randomBytes(32));
  const redirect = redirectUri(port, host);
  writeJson(statePath, {
    state,
    verifier,
    redirectUri: redirect,
    createdAt: Date.now()
  });
  const params = new URLSearchParams({
    client_id: CLIENT_ID,
    response_type: "code",
    redirect_uri: redirect,
    scope: SCOPE,
    code_challenge_method: "S256",
    code_challenge: createChallenge(verifier),
    state
  });
  return `${AUTHORIZE_URL}?${params.toString()}`;
}

function loadToken() {
  const token = readJson(tokenPath);
  if (!token || !token.access_token) return null;
  return token;
}

function tokenIsValid(token) {
  return Boolean(token && token.access_token && Number(token.expiresAt || 0) > Date.now() + 120000);
}

function saveToken(payload) {
  if (!payload || !payload.access_token) {
    throw new Error("Spotify token response did not include an access_token.");
  }
  const expiresIn = Math.max(1, Number(payload.expires_in || 3600));
  const current = loadToken() || {};
  const token = {
    ...current,
    ...payload,
    refresh_token: payload.refresh_token || current.refresh_token || "",
    savedAt: Date.now(),
    expiresAt: Date.now() + expiresIn * 1000
  };
  writeJson(tokenPath, token);
  return token;
}

async function postTokenForm(fields) {
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "Accept": "application/json"
    },
    body: new URLSearchParams(fields)
  });
  const text = await response.text();
  let parsed = {};
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch (_) {
    parsed = { raw: text };
  }
  if (!response.ok) {
    throw new Error(`Spotify token exchange failed: HTTP ${response.status} ${JSON.stringify(parsed)}`);
  }
  return parsed;
}

async function exchangeCode({ code, state }) {
  const record = readJson(statePath);
  if (!record || !record.verifier || !record.redirectUri || record.state !== state) {
    throw new Error("OAuth callback state did not match the active PKCE session.");
  }
  const payload = await postTokenForm({
    client_id: CLIENT_ID,
    grant_type: "authorization_code",
    code,
    redirect_uri: record.redirectUri,
    code_verifier: record.verifier
  });
  return saveToken(payload);
}

async function refreshToken(token) {
  if (!token || !token.refresh_token) return null;
  const payload = await postTokenForm({
    client_id: CLIENT_ID,
    grant_type: "refresh_token",
    refresh_token: token.refresh_token
  });
  return saveToken(payload);
}

async function getAccessToken() {
  const token = loadToken();
  if (tokenIsValid(token)) return token.access_token;
  const refreshed = await refreshToken(token);
  if (tokenIsValid(refreshed)) return refreshed.access_token;
  return "";
}

function openDefaultBrowser(url) {
  return new Promise((resolve) => {
    if (!url) {
      resolve(false);
      return;
    }
    let command = "";
    let args = [];
    if (process.platform === "win32") {
      command = "powershell.exe";
      args = ["-NoProfile", "-Command", "Start-Process", url];
    } else if (process.platform === "darwin") {
      command = "open";
      args = [url];
    } else {
      command = "xdg-open";
      args = [url];
    }
    execFile(command, args, { windowsHide: true }, () => resolve(true));
  });
}

function authStatus() {
  const token = loadToken();
  return {
    authenticated: tokenIsValid(token),
    hasRefreshToken: Boolean(token && token.refresh_token),
    expiresAt: token && token.expiresAt ? new Date(token.expiresAt).toISOString() : ""
  };
}

module.exports = {
  CLIENT_ID,
  SCOPE,
  authStatus,
  createAuthUrl,
  exchangeCode,
  getAccessToken,
  openDefaultBrowser
};
