const firebaseConfig = window.BT_FIREBASE_CONFIG;

firebase.initializeApp(firebaseConfig);
const db = firebase.database();
const auth = firebase.auth();
const table = document.getElementById("bossTable");
const notifications = document.getElementById("notifications");
const columnSelector = document.getElementById("columnSelector");
const themeToggle = document.getElementById("themeToggle");

// ===== BOSS ALERT AUDIO =====
// No extra UI. alert.ogg is local and every boss uses an independent audio source,
// so simultaneous spawns can sound at the same time. Failed starts are retried briefly.
const alertSoundElement = document.getElementById("alertSound");
if (alertSoundElement) {
  try {
    alertSoundElement.preload = "auto";
    alertSoundElement.volume = 1;
    alertSoundElement.load();
  } catch (_) {}
}

let bossAudioContext = null;
let bossAudioBuffer = null;
let bossAudioBytesPromise = null;
let bossAudioDecodePromise = null;
let bossAudioMaster = null;
const pendingBossAlerts = new Map();

function preloadBossAlertBytes() {
  if (bossAudioBytesPromise) return bossAudioBytesPromise;
  bossAudioBytesPromise = fetch("alert.ogg", { cache: "force-cache" })
    .then(response => {
      if (!response.ok) throw new Error(`alert.ogg HTTP ${response.status}`);
      return response.arrayBuffer();
    })
    .catch(error => {
      console.warn("Boss alert preload failed:", error);
      bossAudioBytesPromise = null;
      return null;
    });
  return bossAudioBytesPromise;
}

function getBossAudioContext() {
  if (bossAudioContext) return bossAudioContext;
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return null;
  try {
    bossAudioContext = new AudioContextClass();
    if (typeof bossAudioContext.createDynamicsCompressor === "function") {
      bossAudioMaster = bossAudioContext.createDynamicsCompressor();
      bossAudioMaster.threshold.value = -8;
      bossAudioMaster.knee.value = 16;
      bossAudioMaster.ratio.value = 4;
      bossAudioMaster.attack.value = 0.002;
      bossAudioMaster.release.value = 0.15;
      bossAudioMaster.connect(bossAudioContext.destination);
    }
  } catch (error) {
    console.warn("Web Audio unavailable:", error);
  }
  return bossAudioContext;
}

function bossAudioDestination(context) {
  return bossAudioMaster || context.destination;
}

async function decodeBossAlert() {
  if (bossAudioBuffer) return bossAudioBuffer;
  if (bossAudioDecodePromise) return bossAudioDecodePromise;
  bossAudioDecodePromise = (async () => {
    const context = getBossAudioContext();
    if (!context) return null;
    const bytes = await preloadBossAlertBytes();
    if (!bytes) return null;
    bossAudioBuffer = await context.decodeAudioData(bytes.slice(0));
    return bossAudioBuffer;
  })().catch(error => {
    console.warn("Boss alert decode failed:", error);
    bossAudioDecodePromise = null;
    return null;
  });
  return bossAudioDecodePromise;
}

async function resumeBossAudio() {
  try {
    const context = getBossAudioContext();
    if (!context) return false;
    if (context.state === "suspended") await context.resume();
    if (context.state !== "running") return false;
    await decodeBossAlert();
    return true;
  } catch (_) {
    return false;
  }
}

function retryPendingBossAlerts() {
  const current = now();
  for (const [key, item] of [...pendingBossAlerts.entries()]) {
    if (current - item.expireAt > 15000) {
      pendingBossAlerts.delete(key);
      continue;
    }
    tryStartBossAlert(item.id, item.expireAt);
  }
}

// Existing normal interaction silently prepares sound; no extra button/status is added.
["pointerdown", "keydown", "touchstart"].forEach(type => {
  window.addEventListener(type, () => {
    resumeBossAudio().then(retryPendingBossAlerts);
  }, { passive: true, capture: true });
});
window.addEventListener("focus", () => resumeBossAudio().then(retryPendingBossAlerts));
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") resumeBossAudio().then(retryPendingBossAlerts);
});

function playFallbackBeep() {
  try {
    const context = bossAudioContext;
    if (!context || context.state !== "running") return false;
    const start = context.currentTime;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(880, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.28, start + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.22);
    oscillator.connect(gain);
    gain.connect(bossAudioDestination(context));
    oscillator.start(start);
    oscillator.stop(start + 0.23);
    return true;
  } catch (_) {
    return false;
  }
}

async function playBossAlert() {
  // First choice: decoded local OGG through an independent Web Audio source.
  try {
    const context = getBossAudioContext();
    if (context?.state === "suspended") {
      try { await context.resume(); } catch (_) {}
    }
    const buffer = await decodeBossAlert();
    if (context && context.state === "running" && buffer) {
      const source = context.createBufferSource();
      const gain = context.createGain();
      gain.gain.value = 1;
      source.buffer = buffer;
      source.connect(gain);
      gain.connect(bossAudioDestination(context));
      source.start(context.currentTime);
      return true;
    }
  } catch (error) {
    console.warn("Web Audio boss alert failed:", error);
  }

  // Second choice: a NEW HTMLAudio instance for every boss, so no sound can cut another.
  try {
    const audio = new Audio("alert.ogg");
    audio.preload = "auto";
    audio.volume = 1;
    const result = audio.play();
    if (result && typeof result.then === "function") await result;
    return true;
  } catch (error) {
    console.warn("HTML boss alert failed:", error);
  }

  return playFallbackBeep();
}

async function tryStartBossAlert(id, expireAt) {
  const cell = cellMap.get(id)?.timer;
  if (!cell || !Number.isFinite(+expireAt)) return;

  const alertKey = String(+expireAt);
  if (cell.dataset.alertedExpire === alertKey || cell.dataset.alertingExpire === alertKey) return;

  const pendingKey = `${id}|${alertKey}`;
  pendingBossAlerts.set(pendingKey, { id, expireAt: +expireAt });
  cell.dataset.alertingExpire = alertKey;

  let started = false;
  try {
    started = await playBossAlert();
  } catch (_) {}

  if (cell.dataset.alertingExpire === alertKey) delete cell.dataset.alertingExpire;

  if (started) {
    cell.dataset.alertedExpire = alertKey;
    pendingBossAlerts.delete(pendingKey);
    return;
  }

  // If the browser was temporarily suspended, retry quickly without changing timer/Firebase.
  if (now() - (+expireAt) <= 15000) {
    setTimeout(() => tryStartBossAlert(id, expireAt), 250);
  } else {
    pendingBossAlerts.delete(pendingKey);
  }
}

function triggerBossAlertForExpire(id, expireAt) {
  tryStartBossAlert(id, expireAt);
}

// Download the local file immediately, but do not require AudioContext to be running yet.
preloadBossAlertBytes();

const defaultBossNames = ["Manticore","Dark Kimzark","Minisha","Pluma","Pena Top","Pena Bot","Quadra","Tank Top","Tank Bot","Cây","Sói","Bò","Cauda"];
const defaultBossConfigs = Object.fromEntries(defaultBossNames.map((name, order) => [name, {
  name, order, durationMinutes: 240, sosMinutes: 5, blueMinutes: 5, yellowMinutes: 5, redMinutes: 3
}]));
const DEFAULT_CHANNEL_COUNT = 30;

let currentUser = null;
let currentProfile = {};
let bossConfigs = {};
let visibleBosses = [];
let channels = [];            // danh sách số channel ĐANG BẬT (lấy từ Firebase: channelConfigs)
let timersData = {};
let colorsData = {};
let serverOffset = 0;
let globalTick = null;
const tr = (key, vars={}) => window.BT_I18N?.t(key, vars) || key;

// Bản đồ ô theo id "channel_boss" -> tham chiếu DOM, tạo một lần khi dựng bảng
// (tránh gọi document.getElementById / querySelectorAll hàng trăm lần mỗi giây).
const cellMap = new Map();
const channelCells = new Map();   // số channel -> <td> số channel
const activeIds = new Set();      // các id đang có timer chạy

function isAdmin() { return currentProfile.role === "admin"; }
function logAccess() {
  if (isAdmin()) return "full";
  return currentProfile.logAccess || (currentProfile.canViewLogs === true ? "view" : "none");
}
function canUseBoss(name) { return isAdmin() || currentProfile.allowedBosses?.[name] === true; }
function now() { return Date.now() + serverOffset; }
function configFor(name) { return bossConfigs[name] || defaultBossConfigs[name] || { name, durationMinutes: 240, sosMinutes: 5, blueMinutes: 5, yellowMinutes: 5, redMinutes: 3 }; }

// channelConfigs/c1..cN = { number, enabled }. Không dùng key số thuần (1,2,3...) vì
// Firebase sẽ tự biến thành mảng. Nếu chưa cấu hình gì -> mặc định 30 channel bật.
function channelsFromConfig(raw) {
  const entries = Object.values(raw || {}).filter(c => c && Number.isInteger(+c.number) && +c.number > 0);
  if (!entries.length) return Array.from({ length: DEFAULT_CHANNEL_COUNT }, (_, i) => i + 1);
  return entries.filter(c => c.enabled !== false).map(c => +c.number).sort((a, b) => a - b);
}

// ===== SOS CHANNEL HIGHLIGHT =====
// Nếu bất kỳ boss nào trong cùng một channel đang ở trạng thái SOS,
// số channel sẽ chuyển sang đỏ + đậm. Khi toàn bộ SOS của channel hết/tắt,
// số channel tự trở lại trạng thái bình thường.
const sosChannelStyle = document.createElement("style");
sosChannelStyle.textContent = `
  @keyframes channelSOSBlink {
    0%, 100% {
      color: #ffd500;
      transform: scale(1);
      text-shadow:
        0 0 3px #ffd500,
        0 0 7px #ffcc00;
    }

    50% {
      color: #ffffff;
      transform: scale(1.35);
      text-shadow:
        0 0 5px #ffffff,
        0 0 12px #ffe600,
        0 0 20px #ffcc00;
    }
  }

  @keyframes channelSOSArrow {
    0%, 100% {
      transform: translateY(-50%) translateX(-4px);
      opacity: 0.45;
    }

    50% {
      transform: translateY(-50%) translateX(3px);
      opacity: 1;
    }
  }

  #bossTable td.channel-col.channel-sos {
    color: #ffffff !important;
    font-weight: 900 !important;
    position: relative;
    z-index: 5;
    animation: channelSOSBlink 0.5s ease-in-out infinite;
    transform-origin: center center;
  }

  #bossTable td.channel-col.channel-sos::before {
    content: "➜";
    position: absolute;
    left: 3px;
    top: 50%;
    color: #fff200;
    font-size: 14px;
    font-weight: 900;
    line-height: 1;
    text-shadow:
      0 0 4px #ffffff,
      0 0 8px #fff200,
      0 0 14px #ffcc00;
    animation: channelSOSArrow 0.5s ease-in-out infinite;
    pointer-events: none;
  }

  body.light #bossTable td.channel-col.channel-sos {
    font-weight: 900 !important;
  }
`;
document.head.appendChild(sosChannelStyle);

function isSOSActiveForBoss(data, bossName) {
  if (!data?.checked || !data.sosStart || data.sosOff) return false;

  const sosStart = +data.sosStart;
  if (!Number.isFinite(sosStart)) return false;

  const elapsed = now() - sosStart;
  const sosDuration = Number(configFor(bossName).sosMinutes || 5) * 60000;

  return elapsed >= 0 && elapsed <= sosDuration;
}

function updateSOSChannelHighlights() {
  const sosChannels = new Set();
  for (const id of activeIds) {
    const entry = cellMap.get(id);
    if (entry && isSOSActiveForBoss(timersData[id], entry.config.name)) sosChannels.add(entry.ch);
  }
  channelCells.forEach((cell, ch) => cell.classList.toggle("channel-sos", sosChannels.has(ch)));
}

function applyTheme(mode) {
  document.body.classList.toggle("light", mode === "light");
  themeToggle.textContent = mode === "light" ? "Dark Mode" : "Light Mode";
}
applyTheme(localStorage.getItem("themeMode") || "dark");
themeToggle.onclick = () => {
  const mode = document.body.classList.contains("light") ? "dark" : "light";
  localStorage.setItem("themeMode", mode);
  applyTheme(mode);
};
document.getElementById("logoutButton").onclick = () => auth.signOut().then(() => location.replace("login.html"));
document.getElementById("logButton").onclick = () => location.href = "log.html";
document.getElementById("statsButton").onclick = () => location.href = "stats.html";
document.getElementById("adminButton").onclick = () => location.href = "admin.html";

db.ref(".info/serverTimeOffset").on("value", snap => serverOffset = snap.val() || 0);

auth.onAuthStateChanged(async user => {
  if (!user || user.isAnonymous) return location.replace("login.html");
  currentUser = user;
  try {
    // Đọc song song (trước đây đọc tuần tự: profile -> directory -> bossConfigs).
    const [profileSnap, configSnap, channelSnap] = await Promise.all([
      db.ref("users/" + user.uid).once("value"),
      db.ref("bossConfigs").once("value"),
      db.ref("channelConfigs").once("value").catch(() => null)   // Rules chưa cập nhật -> dùng mặc định
    ]);
    currentProfile = profileSnap.val() || {};
    bossConfigs = configSnap.val() || {};
    channels = channelsFromConfig(channelSnap ? channelSnap.val() : null);
    if (!Object.keys(bossConfigs).length) {
      bossConfigs = defaultBossConfigs;
      if (isAdmin()) db.ref("bossConfigs").set(defaultBossConfigs).catch(() => {});
    }
    // Không chặn việc hiển thị bảng để chờ ghi "lastLoginAt".
    db.ref("directory/" + user.uid).update({
      email: user.email || "",
      displayName: user.displayName || user.email?.split("@")[0] || "User",
      lastLoginAt: firebase.database.ServerValue.TIMESTAMP
    }).catch(() => {});
  } catch (error) {
    console.error(error);
    bossConfigs = defaultBossConfigs;
    channels = channelsFromConfig(null);
  }

  visibleBosses = Object.values(bossConfigs)
    .filter(config => config && config.name && canUseBoss(config.name))
    .sort((a, b) => (a.order ?? 9999) - (b.order ?? 9999) || a.name.localeCompare(b.name));

  const displayName = user.displayName || user.email?.split("@")[0] || "User";
  document.getElementById("userGreeting").innerHTML = "";
  document.getElementById("userGreeting").append(tr("greeting") + " “", Object.assign(document.createElement("strong"), { textContent: displayName }), "”");
  document.getElementById("logButton").style.display = logAccess() !== "none" ? "block" : "none";
  document.getElementById("statsButton").style.display = logAccess() !== "none" ? "block" : "none";
  document.getElementById("adminButton").style.display = isAdmin() ? "block" : "none";
  buildInterface();
  attachFirebaseListeners();
  watchChannelConfigs();
  document.body.classList.remove("auth-pending");

  // Nâng cấp dữ liệu cũ: chỉ Admin, chạy nền, đúng 1 lần/trình duyệt (trước đây mọi user đều tải
  // toàn bộ timers + colors và chờ xong mới hiển thị bảng).
  if (isAdmin() && !localStorage.getItem("bt_legacy_migrated_v7")) {
    setTimeout(() => migrateLegacyBossFields().then(ok => { if (ok) localStorage.setItem("bt_legacy_migrated_v7", "1"); }), 4000);
  }
});

async function migrateLegacyBossFields() {
  try {
    const [timerSnap, colorSnap] = await Promise.all([
      db.ref("timers").once("value"),
      db.ref("colors").once("value")
    ]);
    const allowed = new Set(visibleBosses.map(config => config.name));
    const jobs = [];

    Object.entries(timerSnap.val() || {}).forEach(([id, value]) => {
      const boss = value?.boss || id.split("_").slice(1).join("_");
      if (allowed.has(boss) && !value?.boss) jobs.push(db.ref("timers/" + id).update({ boss }));
    });
    Object.entries(colorSnap.val() || {}).forEach(([id, value]) => {
      const boss = value?.boss || id.split("_").slice(1).join("_");
      if (!allowed.has(boss) || value?.boss) return;
      jobs.push(db.ref("colors/" + id).set(typeof value === "object" ? { ...value, boss } : { active: true, boss }));
    });
    await Promise.all(jobs);
    return true;
  } catch (error) {
    console.warn("Không thể nâng cấp một số timer cũ:", error);
    return false;
  }
}

// ===== HOVER HIGHLIGHT (chỉ cập nhật khi đổi ô, không quét lại cả bảng) =====
let hoverCell = null, hoverRow = null, hoverCol = [];
function clearHover() {
  hoverRow?.classList.remove("highlight-row");
  hoverCol.forEach(c => c.classList.remove("highlight-col"));
  hoverCell = hoverRow = null; hoverCol = [];
}
table.addEventListener("mouseover", event => {
  const cell = event.target.closest("td,th");
  if (!cell || cell === hoverCell) return;
  clearHover();
  hoverCell = cell; hoverRow = cell.parentElement;
  hoverRow.classList.add("highlight-row");
  const col = cell.cellIndex;
  for (const row of table.rows) {
    const c = row.cells[col];
    if (c) { c.classList.add("highlight-col"); hoverCol.push(c); }
  }
});
table.addEventListener("mouseleave", clearHover);

function buildInterface() {
  cellMap.clear(); channelCells.clear(); activeIds.clear(); clearHover();
  table.textContent = "";
  columnSelector.textContent = "";

  const tbody = document.createElement("tbody");
  const header = document.createElement("tr");
  const channelHead = document.createElement("th");
  channelHead.className = "channel-col"; channelHead.textContent = tr("channel"); header.appendChild(channelHead);

  const saved = JSON.parse(localStorage.getItem("columnVisibility") || "{}");
  const selectorFrag = document.createDocumentFragment();
  const hiddenColumns = [];
  visibleBosses.forEach((config, index) => {
    const th = document.createElement("th"); th.textContent = config.name; header.appendChild(th);
    const label = document.createElement("label");
    const toggle = document.createElement("input");
    toggle.type = "checkbox"; toggle.className = "colToggle"; toggle.dataset.col = String(index + 1);
    toggle.checked = saved[config.name] !== false;
    if (!toggle.checked) hiddenColumns.push(index + 1);
    label.append(toggle, document.createTextNode(" " + config.name));
    selectorFrag.appendChild(label);
  });
  columnSelector.appendChild(selectorFrag);
  tbody.appendChild(header);

  for (const ch of channels) {
    const row = document.createElement("tr");
    const channel = document.createElement("td"); channel.className = "channel-col"; channel.textContent = ch;
    row.appendChild(channel);
    channelCells.set(ch, channel);
    for (const config of visibleBosses) {
      const id = `${ch}_${config.name}`;
      const td = document.createElement("td");
      const cb = document.createElement("input"); cb.type = "checkbox"; cb.id = id;
      const timer = document.createElement("div"); timer.className = "timer"; timer.id = "t_" + id; timer.textContent = "--";
      td.append(cb, timer);
      row.appendChild(td);
      cellMap.set(id, { id, ch, config, cb, timer, text: "--", cls: "timer" });
    }
    tbody.appendChild(row);
  }
  table.appendChild(tbody);

  hiddenColumns.forEach(index => toggleColumn(index, false));
  columnSelector.onchange = event => {
    if (!event.target.classList.contains("colToggle")) return;
    const index = +event.target.dataset.col;
    toggleColumn(index, event.target.checked);
    const values = {};
    visibleBosses.forEach((config, i) => values[config.name] = columnSelector.querySelector(`.colToggle[data-col="${i + 1}"]`).checked);
    localStorage.setItem("columnVisibility", JSON.stringify(values));
  };
}

function toggleColumn(index, show) {
  for (const row of table.rows) { if (row.cells[index]) row.cells[index].style.display = show ? "" : "none"; }
}

function getLogUser() {
  return { userUid: currentUser.uid, userEmail: currentUser.email || "Unknown", userName: currentUser.displayName || "" };
}

// ===== SỰ KIỆN Ô: dùng event delegation (3 listener cho cả bảng thay vì ~1.200 listener) =====
async function onCheckboxClick({ id, config, cb }) {
  if (cb.checked) {
    await db.ref("timers/" + id).set({ checked: true, expireAt: now() + config.durationMinutes * 60000, boss: config.name, lastSpawnAt: null });
    db.ref("logs").push({ id, boss: config.name, time: now(), action: "check", ...getLogUser() });
  } else {
    const data = timersData[id];
    if (data?.expireAt) {
      const remain = Math.floor((data.expireAt - now()) / 1000);
      if (remain >= 180 && remain <= (config.durationMinutes * 60 - 120) && !confirm(tr("resetConfirm"))) { cb.checked = true; return; }
    }
    await db.ref("timers/" + id).remove();
    db.ref("logs").push({ id, boss: config.name, time: now(), action: "uncheck", ...getLogUser() });
  }
}
function isCheckbox(el) { return el.tagName === "INPUT" && el.type === "checkbox"; }

table.addEventListener("click", event => {
  const el = event.target;
  if (isCheckbox(el)) {
    const entry = cellMap.get(el.id);
    if (entry) onCheckboxClick(entry);
  } else if (el.classList.contains("timer")) {
    const entry = cellMap.get(el.id.slice(2));
    if (entry && timersData[entry.id]?.checked) db.ref("timers/" + entry.id).update({ sosOff: true });
  }
});

table.addEventListener("contextmenu", event => {
  const el = event.target;
  if (isCheckbox(el)) {
    const entry = cellMap.get(el.id);
    if (!entry) return;
    event.preventDefault();
    const ref = db.ref("colors/" + entry.id);
    ref.once("value").then(snap => snap.exists() ? ref.remove() : ref.set({ active: true, boss: entry.config.name }));
  } else if (el.classList.contains("timer")) {
    const entry = cellMap.get(el.id.slice(2));
    if (!entry) return;
    event.preventDefault();
    const minutes = parseInt(prompt(tr("minutePrompt")), 10);
    if (!Number.isInteger(minutes) || minutes <= 0) return alert(tr("invalidMinutes"));
    db.ref("timers/" + entry.id).set({ checked: true, expireAt: now() + minutes * 60000, boss: entry.config.name, lastSpawnAt: null });
  }
});

// Gom nhiều thay đổi liên tiếp (lúc tải lần đầu có hàng trăm sự kiện) thành 1 lần cập nhật.
let refreshQueued = false;
function scheduleRefresh() {
  if (refreshQueued) return;
  refreshQueued = true;
  setTimeout(() => {
    refreshQueued = false;
    ensureTick();
    tick();   // hiển thị đồng hồ ngay, không chờ nhịp 1 giây kế tiếp
  }, 16);
}

function attachFirebaseListeners() {
  let timersInitialSyncDone = false;
  const timersRef = db.ref("timers");

  // Dùng child_added/changed/removed: mỗi lần chỉ xử lý ĐÚNG ô thay đổi
  // (trước đây mỗi thay đổi làm duyệt lại toàn bộ 30x13 ô).
  const onTimerUpsert = snapshot => {
    const id = snapshot.key, data = snapshot.val();
    const currentTime = now();

    // v6.9.6+: every automatic reset carries the exact spawn time in Firebase.
    const spawnAt = +data?.lastSpawnAt;
    if (Number.isFinite(spawnAt) && currentTime - spawnAt >= -2500 && currentTime - spawnAt <= 15000) {
      triggerBossAlertForExpire(id, spawnAt);
    }

    // Backward-compatible recovery if an older client wins the reset transaction.
    if (timersInitialSyncDone) {
      const previous = timersData[id];
      if (previous?.checked && previous.expireAt && data?.checked && data.expireAt) {
        const oldExpire = +previous.expireAt;
        const newExpire = +data.expireAt;
        const age = currentTime - oldExpire;
        if (newExpire > oldExpire && age >= -2500 && age <= 15000) {
          triggerBossAlertForExpire(id, oldExpire);
        }
      }
    }

    timersData[id] = data;
    updateTimerCell(id, data);
    scheduleRefresh();
  };
  timersRef.on("child_added", onTimerUpsert);
  timersRef.on("child_changed", onTimerUpsert);
  timersRef.on("child_removed", snapshot => {
    delete timersData[snapshot.key];
    updateTimerCell(snapshot.key, null);
    scheduleRefresh();
  });
  // "value" luôn đến sau toàn bộ child_added ban đầu -> đánh dấu đã đồng bộ xong.
  timersRef.once("value", () => { timersInitialSyncDone = true; scheduleRefresh(); });

  const colorsRef = db.ref("colors");
  const onColor = on => snapshot => {
    colorsData[snapshot.key] = on && !!snapshot.val();
    applyColor(snapshot.key, colorsData[snapshot.key]);
  };
  colorsRef.on("child_added", onColor(true));
  colorsRef.on("child_changed", onColor(true));
  colorsRef.on("child_removed", onColor(false));
}

function applyColor(id, on) {
  const entry = cellMap.get(id);
  if (!entry) return;
  entry.cb.classList.toggle("right-clicked", !!on);
  updateBlink(entry.cb, entry.timer);
}

// Admin bật/tắt/thêm channel -> trang chính tự dựng lại bảng, không cần F5.
function watchChannelConfigs() {
  db.ref("channelConfigs").on("value", snapshot => {
    const next = channelsFromConfig(snapshot.val());
    if (next.length === channels.length && next.every((n, i) => n === channels[i])) return;
    channels = next;
    rebuildInterface();
  }, () => {});
}

function rebuildInterface() {
  buildInterface();
  for (const id of Object.keys(timersData)) updateTimerCell(id, timersData[id]);
  for (const id of Object.keys(colorsData)) if (colorsData[id]) applyColor(id, true);
  scheduleRefresh();
}

function setTimerView(entry, text, cls) {
  if (entry.text !== text) { entry.timer.textContent = text; entry.text = text; }
  if (entry.cls !== cls) { entry.timer.className = cls; entry.cls = cls; }
}

function updateTimerCell(id, data) {
  const entry = cellMap.get(id);
  if (!entry) return;
  const { cb, timer: cell } = entry;
  if (!data?.checked || !data.expireAt) {
    activeIds.delete(id);
    cb.checked = false; setTimerView(entry, "--", "timer");
    delete cell.dataset.expire; delete cell.dataset.sosStart; delete cell.dataset.sosOff;
    delete cell.dataset.alertedExpire; delete cell.dataset.alertingExpire;
    return updateBlink(cb, cell);
  }
  activeIds.add(id);
  cb.checked = true;
  cell.dataset.expire = data.expireAt;
  if (data.sosStart) cell.dataset.sosStart = data.sosStart; else delete cell.dataset.sosStart;
  if (data.sosOff) cell.dataset.sosOff = "1"; else delete cell.dataset.sosOff;
  updateBlink(cb, cell);
}

function updateBlink(cb, cell) {
  if (!cb || !cell) return;
  cb.classList.toggle("blink-yellow", cb.classList.contains("right-clicked") && !cell.dataset.expire);
}

function ensureTick() {
  if (globalTick) return;
  globalTick = setInterval(tick, 1000);
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && globalTick) tick(); });

function tick() {
  const nowMs = now();
  const evenSecond = Math.floor(nowMs / 1000) % 2 === 0;
  // Chỉ duyệt các ô ĐANG có timer (không quét toàn bộ DOM mỗi giây).
  for (const id of activeIds) {
    const entry = cellMap.get(id);
    if (!entry) continue;
    const cell = entry.timer, config = entry.config;
    const expire = +cell.dataset.expire;
    const remain = Math.floor((expire - nowMs) / 1000);

    // 00:00 always has highest priority. Never let SOS rendering skip the alert.
    if (remain <= 0) {
      setTimerView(entry, "BOSS", "timer red");
      triggerBossAlertForExpire(id, expire);

      // Keep the expired value on Firebase for ~1 second before auto-reset.
      // This gives every connected client a chance to observe 00:00 locally.
      if (!cell.dataset.resetting) {
        cell.dataset.resetting = "1";
        const expectedExpire = expire;
        const boss = config.name;

        setTimeout(() => {
          db.ref("timers/" + id).transaction(current => {
            if (!current?.checked || current.expireAt !== expectedExpire) return;
            const resetNow = now();
            return {
              checked: true,
              expireAt: resetNow + config.durationMinutes * 60000,
              sosStart: resetNow,
              sosOff: false,
              boss,
              lastSpawnAt: expectedExpire
            };
          }).finally(() => {
            setTimeout(() => delete cell.dataset.resetting, 500);
          });
        }, 1100);
      }
      continue;
    }

    if (cell.dataset.sosStart && !cell.dataset.sosOff) {
      const elapsed = Math.floor((nowMs - +cell.dataset.sosStart) / 1000);
      if (elapsed <= config.sosMinutes * 60 && evenSecond) {
        setTimerView(entry, "_SoS_", "timer red");
        continue;
      }
    }

    const text = `${String(Math.floor(remain / 60)).padStart(2,"0")}:${String(remain % 60).padStart(2,"0")}`;
    const minutes = remain / 60;
    const blueStart = config.durationMinutes - config.blueMinutes;
    setTimerView(entry, text, "timer " + (minutes >= blueStart ? "blue" : minutes <= config.redMinutes ? "red" : minutes <= config.yellowMinutes ? "yellow" : "green"));
  }
  updateSOSChannelHighlights();
  updateNotifications();
}

function updateNotifications() {
  const items = [];
  const current = now();
  for (const id of activeIds) {
    const entry = cellMap.get(id), data = timersData[id];
    if (!entry || !data?.expireAt) continue;
    const remain = Math.floor((data.expireAt - current) / 1000);
    if (remain > 0) items.push({ ch: entry.ch, boss: entry.config.name, remain, config: entry.config });
  }
  items.sort((a, b) => a.remain - b.remain);
  const top = items.slice(0, 5);
  const channelLabel = tr("channel"), remainingLabel = tr("remaining");
  while (notifications.children.length > top.length) notifications.lastElementChild.remove();
  top.forEach((item, i) => {
    let div = notifications.children[i];
    if (!div) { div = document.createElement("div"); notifications.appendChild(div); }
    const text = `${channelLabel} ${item.ch} - Boss ${item.boss} - ${remainingLabel} ${String(Math.floor(item.remain / 60)).padStart(2,"0")}:${String(item.remain % 60).padStart(2,"0")}`;
    const minutes = item.remain / 60;
    const cls = minutes >= item.config.durationMinutes - item.config.blueMinutes ? "blue" : minutes <= item.config.redMinutes ? "red" : minutes <= item.config.yellowMinutes ? "yellow" : "green";
    if (div.textContent !== text) div.textContent = text;
    if (div.className !== cls) div.className = cls;
  });
}

window.addEventListener("bosslanguagechange", () => location.reload());
