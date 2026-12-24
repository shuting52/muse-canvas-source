const { app, BrowserWindow, Menu, dialog, shell, ipcMain, session, net } = require("electron");
const fs = require("fs");
const path = require("path");
const https = require("https");
const crypto = require("crypto");
const os = require("os");

let win = null;
let settingsWin = null;

// ---------- Muse.ai login / session bridge ----------
const MUSE_ORIGIN = "https://muse.ai";
const DEFAULT_MUSE_SPACE_SLUG = "libtvshi-wu-xian-hua-bu";
const MUSE_PARTITION = "persist:muse-canvas";
let museLoginWin = null;
let museLoginTimer = null;

// Normalize a Muse space slug / full space URL / actions URL into the slug.
function normalizeSpaceSlug(input) {
  let raw = String(input == null ? "" : input).trim();
  if (!raw) return "";
  raw = raw.replace(/^[<"'\s]+|[>"'\s]+$/g, "");
  const m = raw.match(/(?:^|\/)s\/([^/?#\s]+)/i);
  if (m) {
    try {
      raw = decodeURIComponent(m[1]);
    } catch {
      raw = m[1];
    }
  } else if (/^https?:\/\//i.test(raw)) {
    try {
      const u = new URL(raw);
      const q = u.searchParams.get("space") || u.searchParams.get("slug");
      if (!q) return "";
      raw = q.trim();
    } catch {
      return "";
    }
  }
  raw = raw.replace(/^\/+|\/+$/g, "");
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(raw)) return "";
  return raw;
}

function extractSpaceSlugFromUrl(url) {
  try {
    const u = new URL(String(url || ""));
    const m = u.pathname.match(/^\/s\/([^/?#]+)/);
    if (!m) return "";
    return normalizeSpaceSlug(m[1]);
  } catch {
    return "";
  }
}

function getSpaceSlug() {
  const saved = readMuseAuth();
  return normalizeSpaceSlug(saved.spaceSlug) || DEFAULT_MUSE_SPACE_SLUG;
}

function setSpaceSlug(input) {
  const slug = normalizeSpaceSlug(input) || DEFAULT_MUSE_SPACE_SLUG;
  const prev = readMuseAuth();
  writeMuseAuth({ ...prev, spaceSlug: slug });
  return slug;
}

function setSpaceSlugHint(input) {
  const slug = normalizeSpaceSlug(input);
  if (!slug) return;
  const prev = readMuseAuth();
  if (prev.spaceSlugHint === slug) return;
  writeMuseAuth({ ...prev, spaceSlugHint: slug });
}

function museAuthFile() {
  return path.join(app.getPath("userData"), "muse-auth.json");
}
function readMuseAuth() {
  try {
    return JSON.parse(fs.readFileSync(museAuthFile(), "utf8")) || {};
  } catch {
    return {};
  }
}
function writeMuseAuth(data) {
  try {
    fs.writeFileSync(museAuthFile(), JSON.stringify(data));
  } catch {
    /* best effort */
  }
}
function looksLikeAuthCookie(cookies) {
  return cookies.some((c) => {
    const n = String(c.name || "").toLowerCase();
    return (
      n === "c_user" ||
      n === "xs" ||
      n === "uid" ||
      n === "user_id" ||
      n.includes("session") ||
      n.includes("token") ||
      n.includes("auth") ||
      n === "hatch_session" ||
      n.startsWith("__host-") ||
      n.startsWith("__secure-")
    );
  });
}
async function computeMuseAuthStatus() {
  const ses = session.fromPartition(MUSE_PARTITION);
  let cookies = [];
  try {
    cookies = await ses.cookies.get({ domain: "muse.ai" });
  } catch {
    cookies = [];
  }
  const saved = readMuseAuth();
  const authCookie = looksLikeAuthCookie(cookies);
  const bearer = String(saved.bearerToken || "").trim();
  const hasCredential = cookies.length > 0 || bearer.length > 0;
  // STRICT: only the verified flag written by museLoginSuccess() counts.
  // Anonymous visitor cookies must never be reported as a login.
  const loggedIn = Boolean(saved.loggedIn) && hasCredential;
  return {
    loggedIn,
    hasSessionCookies: hasCredential,
    authCookie: (authCookie || bearer.length > 0) && loggedIn,
    spaceAccess: Boolean(saved.spaceAccess) && loggedIn,
    spaceSlug: getSpaceSlug(),
    profile: saved.profile && typeof saved.profile === "object" ? saved.profile : {},
    updatedAt: saved.updatedAt || 0,
  };
}
function notifyMuseAuthChanged(status) {
  if (win && !win.isDestroyed()) {
    try {
      win.webContents.send("muse-auth-changed", status || {});
    } catch {
      /* ignore */
    }
  }
}

async function museFetchJson(url, optionsJson) {
  try {
    const u = new URL(String(url));
    if (u.protocol !== "https:" || (u.hostname !== "muse.ai" && !u.hostname.endsWith(".muse.ai"))) {
      return JSON.stringify({ ok: false, status: 0, body: "", error: "museFetch 只允许请求 https://muse.ai" });
    }
    let opts = {};
    try {
      opts = JSON.parse(String(optionsJson || "{}")) || {};
    } catch {
      opts = {};
    }
    const method = String(opts.method || "GET").toUpperCase();
    const headers = { ...(opts.headers || {}) };
    if (!headers["Origin"]) headers["Origin"] = "https://muse.ai";
    if (!headers["Referer"]) headers["Referer"] = "https://muse.ai/";
    const bearer = String(readMuseAuth().bearerToken || "").trim();
    if (bearer && !headers.Authorization && !headers.authorization) {
      headers.Authorization = `Bearer ${bearer}`;
    }
    const ses = session.fromPartition(MUSE_PARTITION);
    const ctrl = new AbortController();
    const timeoutMs = Math.min(Math.max(Number(opts.timeoutMs) || 60000, 5000), 180000);
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await ses.fetch(String(url), {
        method,
        headers,
        body: method === "GET" || method === "HEAD" || opts.body == null ? undefined : String(opts.body),
        signal: ctrl.signal,
        credentials: "include",
      });
      const body = await res.text();
      return JSON.stringify({ ok: res.ok, status: res.status, body });
    } finally {
      clearTimeout(timer);
    }
  } catch (e) {
    return JSON.stringify({
      ok: false,
      status: 0,
      body: "",
      error: e && e.message ? e.message : String(e),
    });
  }
}

// v0.9.8: per-account Muse request with an EXPLICIT Cookie / Bearer header
// (reads standby accounts' quota + name without touching the active Electron
// session partition cookies). Only https://muse.ai / *.muse.ai are allowed;
// cookies are never logged.
function normalizeMuseUrl(raw, base) {
  try {
    const u = new URL(String(raw == null ? "" : raw).trim(), base || "https://muse.ai/");
    if (u.protocol !== "https:") return null;
    u.hash = "";
    if (!u.pathname) u.pathname = "/";
    return u.toString();
  } catch {
    return null;
  }
}

function isAllowedMuseRedirectHost(hostname) {
  const h = String(hostname || "").toLowerCase();
  if (!h) return false;
  if (h === "auth.muse.ai" || h.endsWith(".auth.muse.ai")) return false;
  return h === "muse.ai" || h.endsWith(".muse.ai");
}

// v0.13.7: merge Set-Cookie headers into a Cookie header for the next hop
// (Muse's 307 → / self-redirect carries a refreshed cookie; without merging
// it looks like an endless loop). Ignores foreign domains, honours Max-Age.
function museMergeSetCookies(cookieHeader, setCookies) {
  const jar = new Map();
  for (const piece of String(cookieHeader || "").split(";")) {
    const trimmed = piece.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const name = trimmed.slice(0, eq).trim();
    if (name) jar.set(name, trimmed.slice(eq + 1).trim());
  }
  const now = Date.now();
  for (const raw of setCookies || []) {
    const line = String(raw || "").trim();
    if (!line) continue;
    const parts = line.split(";");
    const nv = parts[0] || "";
    const eq = nv.indexOf("=");
    if (eq <= 0) continue;
    const name = nv.slice(0, eq).trim();
    const value = nv.slice(eq + 1).trim();
    if (!name) continue;
    let expired = value === "";
    let domainOk = true;
    for (let i = 1; i < parts.length; i += 1) {
      const attr = parts[i].trim();
      const low = attr.toLowerCase();
      if (low.startsWith("max-age=")) {
        const secs = Number(attr.slice(8).trim());
        if (Number.isFinite(secs) && secs <= 0) expired = true;
      } else if (low.startsWith("domain=")) {
        const d = attr.slice(7).trim().toLowerCase().replace(/^\./, "");
        if (d && d !== "muse.ai" && !d.endsWith(".muse.ai")) domainOk = false;
      } else if (low.startsWith("expires=")) {
        const t = Date.parse(attr.slice(8).trim());
        if (Number.isFinite(t) && t <= now) expired = true;
      }
    }
    if (!domainOk) continue;
    if (expired) jar.delete(name);
    else jar.set(name, value);
  }
  return Array.from(jar.entries()).map(([k, v]) => `${k}=${v}`).join("; ");
}

// v0.13.5: safe redirect follower (same rules as the Android OkHttp loop and
// client/src/standalone/museQuota.ts): 301/302/303/307/308 up to 5 hops,
// relative Location + trailing-slash normalization, muse.ai-only allowlist,
// cookies + Origin/Referer/UA preserved per hop, loop/limit reported honestly.
function museFetchWithCookieJson(url, optionsJson) {
  return new Promise((resolve) => {
    let opts = {};
    try {
      opts = JSON.parse(String(optionsJson || "{}")) || {};
    } catch {
      opts = {};
    }
    const method = String(opts.method || "GET").toUpperCase();
    const timeoutMs = Math.min(Math.max(Number(opts.timeoutMs) || 20000, 3000), 60000);
    const cookieHeader = String(opts.cookieHeader || "").trim();
    const token = String(opts.token || "").trim();
    const baseHeaders = { ...(opts.headers || {}) };
    const lowerKeys = Object.keys(baseHeaders).map((k) => k.toLowerCase());
    if (!lowerKeys.includes("user-agent")) {
      baseHeaders["User-Agent"] =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
    }
    if (!lowerKeys.includes("origin")) baseHeaders.Origin = "https://muse.ai";
    if (!lowerKeys.includes("referer")) baseHeaders.Referer = "https://muse.ai/";
    if (cookieHeader) baseHeaders.Cookie = cookieHeader;
    if (token && !lowerKeys.includes("authorization")) baseHeaders.Authorization = `Bearer ${token}`;

    const initialUrl = normalizeMuseUrl(url);
    if (!initialUrl || !isAllowedMuseRedirectHost(new URL(initialUrl).hostname)) {
      resolve(JSON.stringify({ ok: false, status: 0, body: "", error: "只允许请求 https://muse.ai 或 *.muse.ai" }));
      return;
    }
    const initialBody =
      method === "GET" || method === "HEAD" || opts.body == null
        ? null
        : Buffer.from(String(opts.body), "utf8");
    if (initialBody && !Object.keys(baseHeaders).some((k) => k.toLowerCase() === "content-type")) {
      baseHeaders["Content-Type"] = "text/plain;charset=UTF-8";
    }

    const REDIRECT_STATUSES = [301, 302, 303, 307, 308];
    const MAX_HOPS = 5;
    // v0.13.7: visited maps URL -> Cookie header at that visit; revisiting the
    // same URL with a NEW cookie (merged from Set-Cookie) is progress.
    const visited = new Map([[initialUrl, cookieHeader]]);
    let redirects = 0;
    const allSetCookies = [];

    const run = (targetUrl, curMethod, curBody, headersIn) => {
      let u;
      try {
        u = new URL(targetUrl);
      } catch (e) {
        resolve(JSON.stringify({ ok: false, status: 0, body: "", error: "无效 URL" }));
        return;
      }
      if (u.protocol !== "https:" || !isAllowedMuseRedirectHost(u.hostname.toLowerCase())) {
        resolve(
          JSON.stringify({ ok: false, status: 0, body: "", error: "只允许请求 https://muse.ai 或 *.muse.ai" }),
        );
        return;
      }
      const headers = { ...headersIn };
      if (curBody) headers["Content-Length"] = String(curBody.length);
      else delete headers["Content-Length"];
      const req = https.request(
        {
          method: curMethod,
          hostname: u.hostname,
          port: 443,
          path: `${u.pathname}${u.search}`,
          headers,
          timeout: timeoutMs,
        },
        (res) => {
          const chunks = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () => {
            const status = res.statusCode || 0;
            const location = res.headers.location || "";
            // v0.13.7: merge Set-Cookie into next hop's Cookie header.
            const scRaw = res.headers["set-cookie"];
            const setCookies = Array.isArray(scRaw) ? scRaw : scRaw ? [scRaw] : [];
            const nextHeadersBase = { ...headers };
            if (setCookies.length) {
              for (const sc of setCookies) if (allSetCookies.length < 24) allSetCookies.push(sc);
              const mergedCookie = museMergeSetCookies(headers.Cookie || headers.cookie || "", setCookies);
              nextHeadersBase.Cookie = mergedCookie;
            }
            const nextCookie = nextHeadersBase.Cookie || "";
            if (REDIRECT_STATUSES.includes(status) && location) {
              let next = null;
              try {
                next = normalizeMuseUrl(location, targetUrl);
              } catch {
                next = null;
              }
              const nh = next ? new URL(next).hostname.toLowerCase() : "";
              if (next && isAllowedMuseRedirectHost(nh)) {
                if (visited.has(next) && visited.get(next) === nextCookie) {
                  resolve(
                    JSON.stringify({
                      ok: false, status, body: "", finalUrl: targetUrl, location,
                      redirectLoop: true, redirects, setCookies: allSetCookies,
                    }),
                  );
                  return;
                }
                if (redirects >= MAX_HOPS) {
                  resolve(
                    JSON.stringify({
                      ok: false, status, body: "", finalUrl: targetUrl, location,
                      redirectLimitReached: true, redirects, setCookies: allSetCookies,
                    }),
                  );
                  return;
                }
                // 303 (and 301/302 for non-GET/HEAD) → GET without body;
                // 307/308 keep the original method and body.
                let nextMethod = curMethod;
                let nextBody = curBody;
                const nextHeaders = { ...nextHeadersBase };
                if (
                  status === 303 ||
                  ((status === 301 || status === 302) && curMethod !== "GET" && curMethod !== "HEAD")
                ) {
                  nextMethod = "GET";
                  nextBody = null;
                  for (const k of Object.keys(nextHeaders)) {
                    if (/^(content-type|content-length|next-action)$/i.test(k)) delete nextHeaders[k];
                  }
                }
                redirects += 1;
                visited.set(next, nextCookie);
                run(next, nextMethod, nextBody, nextHeaders);
                return;
              }
              // Auth host / off-domain / invalid target: never follow (no cookie leak).
              resolve(
                JSON.stringify({
                  ok: false, status, body: "", finalUrl: targetUrl, location, redirects,
                  setCookies: allSetCookies,
                }),
              );
              return;
            }
            const body = status >= 300 && status < 400 ? "" : Buffer.concat(chunks).toString("utf8");
            resolve(
              JSON.stringify({
                ok: status >= 200 && status < 300,
                status,
                body,
                finalUrl: targetUrl,
                location,
                redirects,
                setCookies: allSetCookies,
              }),
            );
          });
        },
      );
      req.on("timeout", () => {
        req.destroy(new Error("timeout"));
      });
      req.on("error", (e) => {
        resolve(
          JSON.stringify({
            ok: false,
            status: 0,
            body: "",
            error: e && e.message ? e.message : String(e),
          }),
        );
      });
      if (curBody) req.write(curBody);
      req.end();
    };
    run(initialUrl, method, initialBody, baseHeaders);
  });
}

// Probe each candidate slug in order until one answers HTTP 2xx, then read
// /api/me for the profile. Candidate list is [captured /s/<slug> hint, configured].
function buildMuseProbeJs(slugs) {
  return `(async function(){
  var slugs = ${JSON.stringify(slugs)};
  var out = { spaceResults: [], meStatus: 0, meBody: "" };
  for (var i = 0; i < slugs.length; i++) {
    var slug = slugs[i];
    try {
      var r = await fetch("/s/" + encodeURIComponent(slug) + "/actions", {
        method: "POST", credentials: "include",
        headers: { "content-type": "application/json", "accept": "application/json" },
        body: JSON.stringify({ action: "listCanvases", args: {} })
      });
      var t = await r.text();
      out.spaceResults.push({ slug: slug, status: r.status, body: t.slice(0, 300) });
      if (r.status >= 200 && r.status < 300) break;
      if (r.status === 401) break;
    } catch (e) {
      out.spaceResults.push({ slug: slug, status: 0, body: "", error: String(e) });
    }
  }
  try {
    var r2 = await fetch("/api/me", { credentials: "include", headers: { "accept": "application/json" } });
    out.meStatus = r2.status;
    out.meBody = (await r2.text()).slice(0, 1500);
  } catch (e) {}
  return out;
})()`;
}

function candidateSpaceSlugs() {
  const out = [];
  const saved = readMuseAuth();
  const hint = normalizeSpaceSlug(saved.spaceSlugHint);
  if (hint) out.push(hint);
  const configured = getSpaceSlug();
  if (!out.includes(configured)) out.push(configured);
  return out;
}

function extractMuseProfile(raw) {
  const out = {};
  try {
    const o = JSON.parse(String(raw || ""));
    const walk = (obj, depth) => {
      if (!obj || typeof obj !== "object" || depth > 4) return;
      const keys = ["user", "profile", "data", "account"];
      if (!out.name) {
        for (const k of ["name", "display_name", "displayName", "full_name", "username"]) {
          if (typeof obj[k] === "string" && obj[k].trim() && obj[k].length <= 80) {
            out.name = obj[k].trim();
            break;
          }
        }
      }
      if (!out.email) {
        for (const k of ["email", "email_address"]) {
          if (typeof obj[k] === "string" && obj[k].includes("@") && obj[k].length < 120) {
            out.email = obj[k].trim();
            break;
          }
        }
      }
      if (!out.avatarUrl) {
        for (const k of ["avatar_url", "avatarUrl", "picture", "profile_picture", "profilePicUrl"]) {
          if (typeof obj[k] === "string" && obj[k].startsWith("http")) {
            out.avatarUrl = obj[k];
            break;
          }
        }
      }
      for (const k of keys) if (obj[k]) walk(obj[k], depth + 1);
    };
    walk(o, 0);
  } catch {
    /* non-JSON body */
  }
  return out;
}

// True only when the JSON body describes a real signed-in Muse user.
// `{user:null}`, error payloads and empty objects return false.
function hasVerifiedMuseUser(raw) {
  if (!raw) return false;
  try {
    const root = JSON.parse(String(raw));
    if (!root || typeof root !== "object") return false;
    const hasId = (o) => {
      if (!o || typeof o !== "object") return false;
      for (const k of ["id", "user_id", "userId", "uid", "email", "username", "handle"]) {
        const v = o[k];
        if (typeof v === "string" && v.trim() && v !== "null") return true;
        if (typeof v === "number" && v > 0) return true;
      }
      if (o.authenticated === true || o.loggedIn === true) return true;
      for (const k of ["name", "display_name", "displayName"]) {
        if (typeof o[k] === "string" && o[k].trim() && o[k] !== "null") return true;
      }
      return false;
    };
    for (const k of ["user", "profile", "account", "data", "me", "viewer", "currentUser"]) {
      if (root[k] && typeof root[k] === "object" && hasId(root[k])) return true;
    }
    for (const k of ["id", "user_id", "userId", "uid", "email", "username", "handle"]) {
      const v = root[k];
      if (typeof v === "string" && v.trim() && v !== "null") return true;
      if (typeof v === "number" && v > 0) return true;
    }
    return false;
  } catch {
    return false;
  }
}

async function museLoginSuccess(profile, spaceAccess, spaceSlug) {
  const prev = readMuseAuth();
  const merged = { ...(prev.profile || {}) };
  for (const k of ["name", "email", "avatarUrl"]) {
    if (profile && profile[k]) merged[k] = profile[k];
  }
  const slug = normalizeSpaceSlug(spaceSlug);
  writeMuseAuth({
    ...prev,
    loggedIn: true,
    spaceAccess: Boolean(spaceAccess),
    ...(slug ? { spaceSlug: slug } : {}),
    profile: merged,
    updatedAt: Date.now(),
  });
  const status = await computeMuseAuthStatus();
  notifyMuseAuthChanged(status);
  if (museLoginWin && !museLoginWin.isDestroyed()) {
    museLoginTimer && clearInterval(museLoginTimer);
    museLoginTimer = null;
    museLoginWin.close();
  }
}

async function checkMuseLoginWindow() {
  if (!museLoginWin || museLoginWin.isDestroyed()) return;
  let probe = null;
  try {
    const probeJs = buildMuseProbeJs(candidateSpaceSlugs());
    probe = await museLoginWin.webContents.executeJavaScript(probeJs, true).catch(() => null);
  } catch {
    probe = null;
  }
  const cookies = await session
    .fromPartition(MUSE_PARTITION)
    .cookies.get({ domain: "muse.ai" })
    .catch(() => []);
  const results = Array.isArray(probe && probe.spaceResults) ? probe.spaceResults : [];
  const winner = results.find((r) => r && r.status >= 200 && r.status < 300 && normalizeSpaceSlug(r.slug));
  if (winner) {
    await museLoginSuccess(extractMuseProfile(probe.meBody), true, normalizeSpaceSlug(winner.slug));
    return;
  }
  // Only a verified /api/me user counts as logged in without space access;
  // anonymous 200/403 responses must not trigger "logged in".
  if (probe && probe.meStatus === 200 && hasVerifiedMuseUser(probe.meBody)) {
    await museLoginSuccess(extractMuseProfile(probe.meBody), false);
  }
}

function openMuseLoginWindow() {
  if (museLoginWin && !museLoginWin.isDestroyed()) {
    museLoginWin.focus();
    return;
  }
  museLoginWin = new BrowserWindow({
    width: 480,
    height: 760,
    parent: win || undefined,
    title: "登录 Muse.ai · 登录成功自动返回",
    backgroundColor: "#0b0c10",
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      partition: MUSE_PARTITION,
    },
  });
  museLoginWin.loadURL(MUSE_ORIGIN + "/");
  museLoginWin.webContents.setWindowOpenHandler(() => ({ action: "allow" }));
  // Capture any /s/<slug> page the user visits inside the login window as a
  // candidate slug hint for the next probe.
  const captureSlug = (_event, url) => {
    const slug = extractSpaceSlugFromUrl(url);
    if (slug) setSpaceSlugHint(slug);
  };
  museLoginWin.webContents.on("did-navigate", captureSlug);
  museLoginWin.webContents.on("did-navigate-in-page", captureSlug);
  museLoginWin.webContents.on("did-finish-load", () => {
    setTimeout(() => void checkMuseLoginWindow(), 600);
  });
  if (museLoginTimer) clearInterval(museLoginTimer);
  museLoginTimer = setInterval(() => void checkMuseLoginWindow(), 1800);
  museLoginWin.on("closed", () => {
    if (museLoginTimer) clearInterval(museLoginTimer);
    museLoginTimer = null;
    museLoginWin = null;
  });
}

ipcMain.handle("muse-auth-status", async () => JSON.stringify(await computeMuseAuthStatus()));
ipcMain.on("muse-get-space-slug", (event) => {
  event.returnValue = getSpaceSlug();
});
ipcMain.on("muse-set-space-slug", (_event, slug) => {
  try {
    setSpaceSlug(slug);
  } catch {
    /* ignore invalid slug */
  }
});
ipcMain.on("muse-set-auth-status", (_event, json) => {
  try {
    const o = JSON.parse(String(json));
    const prev = readMuseAuth();
    const slug = normalizeSpaceSlug(o.spaceSlug);
    writeMuseAuth({
      ...prev,
      loggedIn: Boolean(o.loggedIn),
      spaceAccess: Boolean(o.spaceAccess),
      ...(slug ? { spaceSlug: slug } : {}),
      profile: o.profile && typeof o.profile === "object" ? o.profile : prev.profile || {},
      updatedAt: typeof o.updatedAt === "number" ? o.updatedAt : Date.now(),
    });
  } catch {
    /* ignore malformed payload */
  }
});
ipcMain.on("muse-open-login", () => openMuseLoginWindow());
ipcMain.handle("muse-logout", async () => {
  try {
    const ses = session.fromPartition(MUSE_PARTITION);
    const cookies = await ses.cookies.get({ domain: "muse.ai" });
    for (const c of cookies) {
      const host = String(c.domain || "muse.ai").replace(/^\./, "");
      await ses.cookies.remove(`https://${host}${c.path || "/"}`, c.name).catch(() => {});
    }
  } catch {
    /* best effort */
  }
  writeMuseAuth({ loggedIn: false, spaceAccess: false, profile: {}, bearerToken: "", updatedAt: Date.now() });
  notifyMuseAuthChanged(await computeMuseAuthStatus());
});
// ---- v0.11.0 card-key licensing (same protocol as Android LicenseBridge) ----
const LICENSE_HOSTS = new Set([
  "license.chengshuting.eu.cc",
  "1550807331-be0wfgadnb.ap-guangzhou.tencentscf.com",
]);
function licenseMachineIdentity() {
  const file = path.join(app.getPath("userData"), "license-machine.txt");
  let raw = "";
  try {
    raw = fs.readFileSync(file, "utf8").trim();
  } catch {
    raw = "";
  }
  if (!raw) {
    raw = `${os.hostname()}|${os.platform()}|${os.arch()}|${crypto.randomUUID ? crypto.randomUUID() : Date.now()}`;
    try {
      fs.writeFileSync(file, raw);
    } catch {
      /* best effort */
    }
  }
  const machineId = crypto.createHash("sha256").update("muse-canvas|" + raw).digest("hex");
  const hex12 = machineId.slice(0, 12).toUpperCase();
  return {
    machineId,
    machineLabel: `${hex12.slice(0, 4)}-${hex12.slice(4, 8)}-${hex12.slice(8, 12)}`,
  };
}
function licensePostJson(url, bodyJson) {
  return new Promise((resolve) => {
    try {
      const u = new URL(String(url));
      if (u.protocol !== "https:" || !LICENSE_HOSTS.has(u.hostname.toLowerCase())) {
        resolve(JSON.stringify({ ok: false, status: 0, body: "", error: "只允许请求卡密验证服务器" }));
        return;
      }
      const body = String(bodyJson || "{}");
      const req = https.request(
        {
          hostname: u.hostname,
          path: u.pathname + u.search,
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
            "Content-Length": Buffer.byteLength(body),
            "User-Agent": "MuseCanvasWindows/0.14.13",
          },
          timeout: 12000,
        },
        (res) => {
          let text = "";
          res.setEncoding("utf8");
          res.on("data", (chunk) => (text += chunk));
          res.on("end", () =>
            resolve(
              JSON.stringify({
                ok: res.statusCode >= 200 && res.statusCode < 300,
                status: res.statusCode || 0,
                body: text,
              }),
            ),
          );
        },
      );
      req.on("timeout", () => req.destroy(new Error("连接超时")));
      req.on("error", (e) =>
        resolve(JSON.stringify({ ok: false, status: 0, body: "", error: (e && e.message) || String(e) })),
      );
      req.write(body);
      req.end();
    } catch (e) {
      resolve(
        JSON.stringify({ ok: false, status: 0, body: "", error: (e && e.message) || String(e) }),
      );
    }
  });
}
ipcMain.handle("license-post", async (_event, url, bodyJson) => licensePostJson(url, bodyJson));
ipcMain.handle("license-machine", async () => JSON.stringify(licenseMachineIdentity()));

// v0.14.12 客户端下载（应用内直下，不跳浏览器、不暴露仓库地址）：
// downloads the Android APK or the Windows installer into the OS Downloads
// folder and streams progress back to the page via 「client-download-progress」.
const CLIENT_DOWNLOAD_URLS = {
  android: "https://github.com/shuting52/muse-canvas-source/releases/latest/download/muse-canvas.apk",
  windows: "https://github.com/shuting52/muse-canvas-windows/releases/latest/download/MuseCanvasWindows.exe",
};
ipcMain.handle("client-download", async (event, kind) => {
  const k = kind === "windows" ? "windows" : "android";
  const url = CLIENT_DOWNLOAD_URLS[k];
  const fileName = k === "android" ? "muse-canvas.apk" : "MuseCanvasWindows.exe";
  const send = (payload) => {
    try {
      event.sender.send("client-download-progress", JSON.stringify(payload));
    } catch {
      /* window closed */
    }
  };
  try {
    const dir = app.getPath("downloads");
    fs.mkdirSync(dir, { recursive: true });
    const basePath = path.join(dir, fileName);
    const outPath = fs.existsSync(basePath)
      ? path.join(dir, fileName.replace(/(\.[^.]+)$/, `-${Date.now()}$1`))
      : basePath;
    await new Promise((resolve, reject) => {
      const req = net.request({ url, redirect: "follow" });
      req.on("response", (res) => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          reject(new Error(`下载服务器返回 ${res.statusCode}`));
          return;
        }
        const total = Number(res.headers["content-length"]) || 0;
        let done = 0;
        let lastPct = -1;
        const file = fs.createWriteStream(outPath);
        res.on("data", (chunk) => {
          file.write(chunk);
          done += chunk.length;
          const pct = total > 0 ? Math.min(99, Math.floor((done * 100) / total)) : -1;
          if (pct !== lastPct) {
            lastPct = pct;
            send({ kind: k, progress: pct, status: "downloading", message: "正在下载…" });
          }
        });
        res.on("end", () => file.end(() => resolve()));
        res.on("error", (e) => {
          file.destroy();
          reject(e);
        });
      });
      req.on("error", reject);
      req.end();
    });
    send({
      kind: k,
      progress: 100,
      status: "done",
      message: `已保存到系统「下载」文件夹：${outPath}`,
      savedPath: outPath,
    });
    return JSON.stringify({ ok: true, kind: k, savedPath: outPath });
  } catch (e) {
    const msg = (e && e.message) || "下载失败";
    send({ kind: k, progress: 0, status: "error", message: msg });
    return JSON.stringify({ ok: false, kind: k, error: msg });
  }
});

ipcMain.handle("muse-fetch", async (_event, url, optionsJson) => museFetchJson(url, optionsJson));
// v0.14.13: CORS-free reference-image download for Muse direct mode.
async function refImageDownloadJson(url, optionsJson) {
  try {
    if (!/^https?:\/\//i.test(String(url || ""))) {
      return JSON.stringify({ ok: false, status: 0, error: "只支持 http(s) 图片地址" });
    }
    const opts = optionsJson ? JSON.parse(optionsJson) : {};
    const maxBytes = Math.min(30 * 1024 * 1024, Number(opts.maxBytes) || 20 * 1024 * 1024);
    const res = await fetch(url, { redirect: "follow" });
    if (!res.ok) return JSON.stringify({ ok: false, status: res.status, error: `下载失败（HTTP ${res.status}）` });
    const mime = (res.headers.get("content-type") || "").split(";", 1)[0].trim().toLowerCase();
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length) return JSON.stringify({ ok: false, status: res.status, error: "下载到的图片是空文件" });
    if (buf.length > maxBytes) return JSON.stringify({ ok: false, status: res.status, error: "图片超过大小上限" });
    return JSON.stringify({ ok: true, status: res.status, mime, bytes: buf.length, base64: buf.toString("base64") });
  } catch (e) {
    return JSON.stringify({ ok: false, status: 0, error: (e && e.message) || "下载失败" });
  }
}
ipcMain.handle("ref-image-download", async (_event, url, optionsJson) =>
  refImageDownloadJson(url, optionsJson),
);
ipcMain.handle("muse-fetch-with-cookie", async (_event, url, optionsJson) =>
  museFetchWithCookieJson(url, optionsJson),
);

// 「粘贴 Cookie / Token 绑定」 — auto-detect Cookie-Editor JSON / raw Cookie
// header / Bearer token, write into the persisted Electron session, and return
// { ok, kind, count, error? }. JS verifies against /actions + /api/me after.
function saveDesktopToken(token) {
  const prev = readMuseAuth();
  writeMuseAuth({ ...prev, bearerToken: token });
  return { ok: true, kind: "bearer-token", count: 1 };
}

async function importMuseCredentials(raw) {
  const text = String(raw || "").trim();
  if (!text) {
    return { ok: false, kind: "empty", count: 0, error: "请先粘贴 Cookie、Cookie-Editor JSON 或 Bearer Token" };
  }
  const ses = session.fromPartition(MUSE_PARTITION);
  if (text.startsWith("[") || text.startsWith("{")) {
    let arr = null;
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) arr = parsed;
      else if (parsed && Array.isArray(parsed.cookies)) arr = parsed.cookies;
      else if (parsed && typeof parsed === "object" && parsed.name) arr = [parsed];
    } catch {
      arr = null;
    }
    if (arr) {
      const pairs = arr
        .filter((c) => c && typeof c.name === "string" && c.name.trim())
        .map((c) => ({
          name: c.name.trim(),
          value: String(c.value == null ? "" : c.value),
          domain: typeof c.domain === "string" ? c.domain.trim() : "",
          path: typeof c.path === "string" && c.path.startsWith("/") ? c.path : "/",
          httpOnly: Boolean(c.httpOnly),
        }));
      if (!pairs.length) {
        return { ok: false, kind: "cookie-json", count: 0, error: "JSON 里没有找到有效的 Cookie（缺少 name / value）" };
      }
      let count = 0;
      for (const c of pairs) {
        try {
          let rawDomain = (c.domain || "muse.ai").replace(/^\./, "").toLowerCase();
          if (rawDomain !== "muse.ai" && !rawDomain.endsWith(".muse.ai")) rawDomain = "muse.ai";
          const details = {
            url: `https://${rawDomain}/`,
            name: c.name,
            value: c.value,
            path: c.path,
            secure: true,
            httpOnly: c.httpOnly,
          };
          if (c.domain && rawDomain !== "muse.ai" && !c.name.startsWith("__Host-")) {
            details.domain = `.${rawDomain}`;
          }
          await ses.cookies.set(details);
          count += 1;
          if (rawDomain !== "muse.ai") {
            await ses.cookies
              .set({ url: "https://muse.ai/", name: c.name, value: c.value, path: c.path, secure: true })
              .catch(() => {});
          }
        } catch {
          /* skip one malformed cookie, keep the rest */
        }
      }
      return count > 0
        ? { ok: true, kind: "cookie-json", count }
        : { ok: false, kind: "cookie-json", count: 0, error: "Cookie 写入失败，请检查格式" };
    }
    if (text.startsWith("[")) {
      return { ok: false, kind: "invalid", count: 0, error: "JSON Cookie 解析失败，请确认粘贴的是完整的 Cookie-Editor 导出数组" };
    }
  }
  if (/^bearer\s+/i.test(text)) {
    const token = text.replace(/^bearer\s+/i, "").trim().replace(/^["']|["']$/g, "");
    if (!token) return { ok: false, kind: "bearer-token", count: 0, error: "Bearer 后面没有 Token" };
    return saveDesktopToken(token);
  }
  const isCookieHeader = /^cookie:/i.test(text);
  const headerText = isCookieHeader ? text.slice(7) : text;
  if (isCookieHeader || text.includes(";") || text.includes("=")) {
    const pairs = headerText
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((item) => {
        const i = item.indexOf("=");
        if (i <= 0) return null;
        return { name: item.slice(0, i).trim(), value: item.slice(i + 1).trim() };
      })
      .filter((p) => p && p.name);
    if (pairs.length) {
      let count = 0;
      for (const p of pairs) {
        try {
          await ses.cookies.set({ url: "https://muse.ai/", name: p.name, value: p.value, path: "/", secure: true });
          count += 1;
        } catch {
          /* skip */
        }
      }
      return count > 0
        ? { ok: true, kind: "cookie-header", count }
        : { ok: false, kind: "cookie-header", count: 0, error: "Cookie 写入失败，请检查格式" };
    }
  }
  const rawToken = text.replace(/^["']|["']$/g, "").trim();
  if (rawToken && !/[\s=;]/.test(rawToken)) return saveDesktopToken(rawToken);
  return { ok: false, kind: "invalid", count: 0, error: "无法识别格式：请粘贴 Cookie-Editor JSON、Cookie 字符串或 Bearer Token" };
}

ipcMain.handle("muse-import-credentials", async (_event, raw) =>
  JSON.stringify(await importMuseCredentials(raw)),
);

function resolveWebEntry() {
  const candidates = [
    // Bundled by `bun run build:standalone:windows` (copied into platforms/windows/web)
    path.join(__dirname, "..", "web", "index.html"),
    // Local checkout: root `bun run build:standalone` writes client/dist
    path.join(__dirname, "..", "..", "..", "client", "dist", "index.html"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function openSettingsWindow() {
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.focus();
    return;
  }
  settingsWin = new BrowserWindow({
    width: 620,
    height: 480,
    parent: win || undefined,
    modal: Boolean(win),
    resizable: false,
    title: "后端设置 · Muse无限画布",
    backgroundColor: "#05070d",
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      partition: "persist:muse-canvas",
    },
  });
  settingsWin.loadFile(path.join(__dirname, "settings.html"));
  settingsWin.on("closed", () => {
    settingsWin = null;
  });
}

function createWindow() {
  const entry = resolveWebEntry();
  win = new BrowserWindow({
    width: 1500,
    height: 950,
    minWidth: 980,
    minHeight: 620,
    backgroundColor: "#05070d",
    title: "Muse无限画布",
    icon: path.join(__dirname, "..", "build", "icon.png"),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, "preload.js"),
      // The bundled page is loaded from app files (file://) and talks to a
      // user-configured action gateway / traffic-pool backend, so cross-origin
      // fetch must not be blocked by the file:// origin's opaque CORS policy.
      webSecurity: false,
      partition: "persist:muse-canvas",
    },
  });
  win.maximize();

  if (!entry) {
    dialog.showErrorBox(
      "还没有构建前端页面",
      "找不到 client/dist/index.html。\n\n请先在本仓库根目录运行：\n  bun install\n  bun run build:standalone:windows\n然后再启动 Windows 端。",
    );
    app.quit();
    return;
  }
  win.loadFile(entry);

  // 外链一律走系统浏览器，窗口内不打开任意远程页面。
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    if (url === win.webContents.getURL()) return;
    if (/^https?:\/\//i.test(url)) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });

  const menu = Menu.buildFromTemplate([
    {
      label: "画布",
      submenu: [
        {
          label: "重新加载",
          accelerator: "CmdOrCtrl+R",
          click: () => win && !win.isDestroyed() && win.webContents.reload(),
        },
        {
          label: "回到主页",
          accelerator: "CmdOrCtrl+Shift+H",
          click: () =>
            win &&
            !win.isDestroyed() &&
            win.webContents.executeJavaScript(
              "localStorage.removeItem('muse-canvas-reopen-target'); sessionStorage.removeItem('muse-canvas-current'); window.location.reload()",
            ),
        },
        { type: "separator" },
        {
          label: "后端 / 流量池地址…",
          accelerator: "CmdOrCtrl+,",
          click: openSettingsWindow,
        },
        { type: "separator" },
        {
          label: "开发者工具",
          accelerator: "F12",
          click: () => win && !win.isDestroyed() && win.webContents.toggleDevTools(),
        },
        { type: "separator" },
        { label: "退出", role: "quit" },
      ],
    },
    {
      label: "说明",
      submenu: [
        {
          label: "使用说明",
          click: () =>
            dialog.showMessageBox(win, {
              type: "info",
              title: "Muse无限画布 Windows 版",
              message: "直接运行原项目 client/ 的完整独立版",
              detail:
                "· 创作台、Skill 中心、无限画布、短剧工作室、Agent 全自动、待发布、API Key 设置全部内置，不再套壳打开 muse.ai，也不再自动模拟点击。\n" +
                "· 菜单「画布 → 后端 / 流量池地址…」里配置后端网关或流量池地址（默认 ./actions 用于 Muse 空间；独立版填你的后端地址，如 https://pool.example.com → POST https://pool.example.com/actions）。\n" +
                "· 数据（画布、设置、API Key）只保存在本机。",
            }),
        },
        {
          label: "打开后端设置",
          click: openSettingsWindow,
        },
      ],
    },
  ]);
  Menu.setApplicationMenu(menu);
}

app.whenReady().then(() => {
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
