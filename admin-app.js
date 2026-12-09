const firebaseConfig = window.BT_FIREBASE_CONFIG;
firebase.initializeApp(firebaseConfig);
const db = firebase.database();
const auth = firebase.auth();
const $ = id => document.getElementById(id);
const uidInput = $("uid"), roleInput = $("role"), statusBox = $("status"), bossesBox = $("bosses"), userList = $("userList");
let directoryData = {}, permissionsData = {}, bossConfigs = {}, channelConfigs = {}, selectedUserUid = "";
let directoryLoaded = false, permissionsLoaded = false, bossConfigsLoaded = false, channelsLoaded = false;
const initialBossNames = ["Manticore","Dark Kimzark","Minisha","Pluma","Pena Top","Pena Bot","Quadra","Tank Top","Tank Bot","Cây","Sói","Bò","Cauda"];
const DEFAULT_CHANNEL_COUNT = 30, MAX_CHANNEL_NUMBER = 200;
let defaultsCreated = false;

auth.onAuthStateChanged(async user => {
  if (!user || user.isAnonymous) return location.replace("login.html");
  const profile = (await db.ref("users/" + user.uid).once("value")).val() || {};
  if (profile.role !== "admin") return location.replace("index.html");
  document.body.classList.remove("auth-pending");
  db.ref("directory").on("value", s => { directoryData = s.val() || {}; directoryLoaded = true; renderUsers(); });
  db.ref("users").on("value", s => { permissionsData = s.val() || {}; permissionsLoaded = true; renderUsers(); scheduleTimerAccessSync(); });
  db.ref("channelConfigs").on("value", s => {
    channelConfigs = s.val() || {}; channelsLoaded = true;
    renderChannels(); scheduleTimerAccessSync();
  }, () => {
    // Rules chưa có nhánh channelConfigs -> vẫn dùng mặc định 30 channel và báo cho admin.
    channelsLoaded = true; renderChannels(); scheduleTimerAccessSync();
    setChannelStatus("Không đọc/ghi được cấu hình channel. Hãy cập nhật Firebase Rules (file firebase-rules.json) rồi tải lại trang.", true);
  });
  db.ref("bossConfigs").on("value", async s => {
    bossConfigs = s.val() || {};
    if (!Object.keys(bossConfigs).length && !defaultsCreated) {
      defaultsCreated = true;
      const defaults = Object.fromEntries(initialBossNames.map((name, order) => [name, { name, order, durationMinutes: 240, sosMinutes: 5, blueMinutes: 5, yellowMinutes: 5, redMinutes: 3 }]));
      await db.ref("bossConfigs").set(defaults);
      return;
    }
    bossConfigsLoaded = true;
    renderBossOptions(); renderBossConfigs(); renderUsers();
  });
});

/* ======================= CHANNEL ======================= */
// channelConfigs/c1..cN = { number, enabled }  (không dùng key số thuần để Firebase không biến thành mảng)
function channelEntries() {
  const list = Object.values(channelConfigs)
    .filter(c => c && Number.isInteger(+c.number) && +c.number > 0)
    .map(c => ({ number: +c.number, enabled: c.enabled !== false }));
  if (!list.length) return Array.from({ length: DEFAULT_CHANNEL_COUNT }, (_, i) => ({ number: i + 1, enabled: true }));
  return list.sort((a, b) => a.number - b.number);
}
function channelNumbers() { return channelEntries().map(c => c.number); }
function setChannelStatus(text, error = false) { const box = $("channelStatus"); box.textContent = text; box.style.color = error ? "#ff7b72" : "#79c0ff"; }

const channelChips = new Map(); // number -> { label, box }
function renderChannels() {
  if (!channelsLoaded) return;
  const grid = $("channelGrid"), entries = channelEntries(), seen = new Set();
  entries.forEach((c, index) => {
    seen.add(c.number);
    let chip = channelChips.get(c.number);
    if (!chip) {
      const label = document.createElement("label"), box = document.createElement("input");
      label.className = "ch-chip"; box.type = "checkbox"; box.dataset.ch = String(c.number);
      label.append(box, document.createTextNode(String(c.number)));
      chip = { label, box }; channelChips.set(c.number, chip);
    }
    chip.box.checked = c.enabled;
    chip.label.classList.toggle("off", !c.enabled);
    if (grid.children[index] !== chip.label) grid.insertBefore(chip.label, grid.children[index] || null);
  });
  for (const [number, chip] of channelChips) if (!seen.has(number)) { chip.label.remove(); channelChips.delete(number); }
  const on = entries.filter(c => c.enabled).length;
  $("channelSummary").textContent = `Đang bật ${on} / ${entries.length} channel`;
  const max = entries.length ? entries[entries.length - 1].number : 0;
  if (document.activeElement !== $("addChannelCount")) $("addChannelCount").title = `Channel tiếp theo sẽ là ${max + 1}`;
}

async function applyChannelChanges(changes) {
  const updates = {};
  // Lần đầu (chưa lưu gì): ghi đủ cấu hình mặc định 1..30 rồi mới áp dụng thay đổi.
  if (!Object.keys(channelConfigs).length) channelEntries().forEach(c => updates[`channelConfigs/c${c.number}`] = { number: c.number, enabled: c.enabled });
  Object.entries(changes).forEach(([n, enabled]) => updates[`channelConfigs/c${n}`] = { number: +n, enabled });
  if (!Object.keys(updates).length) return;
  try { await db.ref().update(updates); setChannelStatus("Đã lưu cài đặt channel."); }
  catch (error) { console.error(error); renderChannels(); setChannelStatus("Không thể lưu. Kiểm tra quyền Admin / Firebase Rules (cần nhánh channelConfigs).", true); }
}

$("channelGrid").onchange = event => {
  const box = event.target;
  if (box.dataset.ch) applyChannelChanges({ [box.dataset.ch]: box.checked });
};
$("addChannel").onclick = () => {
  const count = Math.floor(+$("addChannelCount").value);
  if (!Number.isFinite(count) || count < 1 || count > 50) return setChannelStatus("Số channel thêm phải từ 1 đến 50.", true);
  const nums = channelNumbers(), start = (nums.length ? nums[nums.length - 1] : 0) + 1;
  if (start + count - 1 > MAX_CHANNEL_NUMBER) return setChannelStatus(`Tối đa ${MAX_CHANNEL_NUMBER} channel.`, true);
  const changes = {};
  for (let n = start; n < start + count; n++) changes[n] = true;
  applyChannelChanges(changes).then(() => setChannelStatus(count === 1 ? `Đã thêm channel ${start}.` : `Đã thêm channel ${start} → ${start + count - 1}.`));
};
function setRange(enabled) {
  const from = Math.floor(+$("rangeFrom").value), to = Math.floor(+$("rangeTo").value);
  if (!Number.isFinite(from) || !Number.isFinite(to) || from < 1 || to < from) return setChannelStatus("Khoảng channel không hợp lệ (Từ ≤ Đến).", true);
  const changes = {};
  channelNumbers().filter(n => n >= from && n <= to).forEach(n => changes[n] = enabled);
  if (!Object.keys(changes).length) return setChannelStatus("Không có channel nào trong khoảng này.", true);
  applyChannelChanges(changes).then(() => setChannelStatus(`Đã ${enabled ? "bật" : "tắt"} channel ${from} → ${to}.`));
}
$("rangeOff").onclick = () => setRange(false);
$("rangeOn").onclick = () => setRange(true);
$("enableAll").onclick = () => {
  const changes = {};
  channelNumbers().forEach(n => changes[n] = true);
  applyChannelChanges(changes).then(() => setChannelStatus("Đã bật tất cả channel."));
};

/* ======================= QUYỀN TIMER ======================= */
// Rules cho phép ghi timer theo timerAccess/<uid>/<channel>_<boss>. Chỉ ghi lại phần THAY ĐỔI
// (trước đây mỗi lần users đổi là ghi lại toàn bộ cây timerAccess).
let timerAccessCache = null, syncTimer = 0, syncing = false, syncAgain = false;
function scheduleTimerAccessSync() { clearTimeout(syncTimer); syncTimer = setTimeout(syncTimerAccess, 400); }
function sameKeys(a, b) {
  const ka = Object.keys(a || {}), kb = Object.keys(b || {});
  return ka.length === kb.length && ka.every(k => b && b[k] === true);
}
async function syncTimerAccess() {
  if (!permissionsLoaded || !channelsLoaded) return;
  if (syncing) { syncAgain = true; return; }
  syncing = true;
  try {
    if (timerAccessCache === null) timerAccessCache = (await db.ref("timerAccess").once("value")).val() || {};
    const numbers = channelNumbers(), desired = {}, updates = {};
    Object.entries(permissionsData).forEach(([uid, profile]) => {
      if (profile?.role === "admin") return;
      const userAccess = {};
      Object.entries(profile?.allowedBosses || {}).forEach(([boss, allowed]) => {
        if (!allowed) return;
        numbers.forEach(channel => userAccess[`${channel}_${boss}`] = true);
      });
      desired[uid] = userAccess;
    });
    Object.entries(desired).forEach(([uid, access]) => {
      if (!sameKeys(access, timerAccessCache[uid])) updates[`timerAccess/${uid}`] = Object.keys(access).length ? access : null;
    });
    Object.keys(timerAccessCache).forEach(uid => { if (!(uid in desired)) updates[`timerAccess/${uid}`] = null; });
    if (Object.keys(updates).length) { await db.ref().update(updates); timerAccessCache = desired; }
  } catch (error) { console.error("Không thể đồng bộ quyền timer:", error); timerAccessCache = null; }
  finally { syncing = false; if (syncAgain) { syncAgain = false; scheduleTimerAccessSync(); } }
}

/* ======================= PHÂN QUYỀN USER ======================= */
function orderedBosses() { return Object.values(bossConfigs).filter(Boolean).sort((a, b) => (a.order ?? 9999) - (b.order ?? 9999) || a.name.localeCompare(b.name)); }
function bossNames() { return orderedBosses().map(x => x.name); }
function setStatus(text, error = false) { statusBox.textContent = text; statusBox.style.color = error ? "#ff7b72" : "#79c0ff"; }
function logLabel(profile) {
  if (profile.role === "admin" || profile.logAccess === "full") return "Full";
  if (profile.logAccess === "view" || profile.canViewLogs === true) return "Chỉ xem";
  return "Không";
}
function renderBossOptions() {
  const selected = selectedUserUid
    ? new Set(Object.entries(permissionsData[selectedUserUid]?.allowedBosses || {}).filter(([, allowed]) => allowed).map(([name]) => name))
    : new Set([...bossesBox.querySelectorAll("input:checked")].map(x => x.value));
  bossesBox.innerHTML = "";
  bossNames().forEach(name => {
    const label = document.createElement("label"), box = document.createElement("input");
    box.type = "checkbox"; box.value = name; box.checked = selected.has(name); label.append(box, document.createTextNode(name)); bossesBox.appendChild(label);
  });
}
function renderUsers() {
  if (!directoryLoaded || !permissionsLoaded || !bossConfigsLoaded) {
    userList.innerHTML = '<tr><td colspan="4" class="empty">Đang đồng bộ dữ liệu người dùng và quyền boss...</td></tr>';
    return;
  }
  const uids = [...new Set([...Object.keys(directoryData), ...Object.keys(permissionsData)])]; userList.innerHTML = "";
  if (!uids.length) { userList.innerHTML = '<tr><td colspan="4" class="empty">Chưa có người dùng.</td></tr>'; return; }
  uids.sort((a, b) => (directoryData[a]?.email || a).localeCompare(directoryData[b]?.email || b));
  const names = bossNames(), frag = document.createDocumentFragment();
  uids.forEach(uid => {
    const info = directoryData[uid] || {}, p = permissionsData[uid] || {};
    const row = document.createElement("tr"); row.className = "user-row"; row.dataset.uid = uid;
    if (uid === selectedUserUid) row.classList.add("selected");
    const account = document.createElement("td"); account.innerHTML = `<strong></strong><div class="empty"></div>`; account.children[0].textContent = info.email || info.displayName || "Chưa có email"; account.children[1].textContent = uid;
    const role = document.createElement("td"); role.textContent = p.role === "admin" ? "Admin" : "User";
    const log = document.createElement("td"); log.textContent = logLabel(p);
    const rights = document.createElement("td"); const list = p.role === "admin" ? ["Tất cả boss"] : names.filter(n => p.allowedBosses?.[n]);
    if (!list.length) { rights.textContent = "Chưa được cấp boss"; rights.className = "empty"; } else list.forEach(n => { const b = document.createElement("span"); b.className = "badge"; b.textContent = n; rights.appendChild(b); });
    row.append(account, role, log, rights); frag.appendChild(row);
  });
  userList.appendChild(frag);
}
// Event delegation: 1 listener cho cả danh sách user.
userList.onclick = event => { const row = event.target.closest(".user-row"); if (row) selectUser(row.dataset.uid); };
function selectUser(uid) {
  selectedUserUid = uid;
  const p = permissionsData[uid] || {}; uidInput.value = uid; roleInput.value = p.role === "admin" ? "admin" : "user";
  $("logAccess").value = p.role === "admin" ? "full" : (p.logAccess || (p.canViewLogs ? "view" : "none"));
  $("logAccess").disabled = p.role === "admin";
  bossesBox.querySelectorAll("input").forEach(x => x.checked = !!p.allowedBosses?.[x.value]);
  userList.querySelectorAll(".user-row").forEach(r => r.classList.toggle("selected", r.dataset.uid === uid));
}
$("load").onclick = () => uidInput.value.trim() ? selectUser(uidInput.value.trim()) : setStatus("Vui lòng nhập UID.", true);
$("save").onclick = async () => {
  const uid = uidInput.value.trim(); if (!uid) return setStatus("Vui lòng chọn người dùng.", true);
  const allowedBosses = {}; bossesBox.querySelectorAll("input:checked").forEach(x => allowedBosses[x.value] = true);
  await db.ref("users/" + uid).set({ role: roleInput.value, logAccess: roleInput.value === "admin" ? "full" : $("logAccess").value, allowedBosses, updatedAt: firebase.database.ServerValue.TIMESTAMP });
  setStatus("Đã lưu phân quyền.");
};
roleInput.onchange = () => { const a = roleInput.value === "admin", x = $("logAccess"); x.disabled = a; if (a) x.value = "full"; };

/* ======================= QUẢN LÝ LOẠI BOSS (sửa trực tiếp trên từng dòng) ======================= */
const FIELDS = ["durationMinutes", "sosMinutes", "blueMinutes", "yellowMinutes", "redMinutes"];
const bossRows = new Map();   // tên boss -> { tr, name, inputs{}, pos, up, down, update, orig }
function bossStatus(text, error = false) { const box = $("bossStatus"); box.textContent = text; box.style.color = error ? "#ff7b72" : "#79c0ff"; }

function createBossRow() {
  const tr = document.createElement("tr");
  const r = { tr, orig: null, inputs: {} };

  const posCell = document.createElement("td"); posCell.className = "pos-cell";
  r.up = Object.assign(document.createElement("button"), { type: "button", className: "arrow-btn", textContent: "▲", title: "Đưa lên trên" });
  r.pos = Object.assign(document.createElement("span"), { className: "pos-num" });
  r.down = Object.assign(document.createElement("button"), { type: "button", className: "arrow-btn", textContent: "▼", title: "Đưa xuống dưới" });
  posCell.append(r.up, r.pos, r.down);

  const nameCell = document.createElement("td");
  r.name = Object.assign(document.createElement("input"), { type: "text", className: "name-input" });
  nameCell.appendChild(r.name);
  tr.append(posCell, nameCell);

  FIELDS.forEach(f => {
    const td = document.createElement("td");
    const input = Object.assign(document.createElement("input"), { type: "number", min: f === "durationMinutes" ? "1" : "0" });
    r.inputs[f] = input; td.appendChild(input); tr.appendChild(td);
  });

  const updateCell = document.createElement("td"), deleteCell = document.createElement("td");
  r.update = Object.assign(document.createElement("button"), { type: "button", className: "btn-update", textContent: "CẬP NHẬT", disabled: true });
  r.del = Object.assign(document.createElement("button"), { type: "button", className: "btn-delete", textContent: "XÓA" });
  updateCell.appendChild(r.update); deleteCell.appendChild(r.del);
  tr.append(updateCell, deleteCell);
  return r;
}
function rowInputs(r) { return [["name", r.name], ...FIELDS.map(f => [f, r.inputs[f]])]; }
function fieldDiffers(r, key, input) {
  if (!r.orig) return false;
  return key === "name" ? input.value.trim() !== r.orig.name : (+input.value) !== (+r.orig[key]) || input.value === "";
}
function refreshDirty(r) {
  let dirty = false;
  rowInputs(r).forEach(([key, input]) => { const d = fieldDiffers(r, key, input); input.classList.toggle("changed", d); dirty = dirty || d; });
  r.tr.classList.toggle("dirty-row", dirty);
  r.update.disabled = !dirty;
  return dirty;
}
function fillRow(r) {
  r.name.value = r.orig.name;
  FIELDS.forEach(f => r.inputs[f].value = r.orig[f]);
}

function renderBossConfigs() {
  const body = $("bossConfigList"), list = orderedBosses(), seen = new Set();
  list.forEach((c, index) => {
    seen.add(c.name);
    let r = bossRows.get(c.name);
    if (!r) { r = createBossRow(); bossRows.set(c.name, r); }
    const wasDirty = r.orig ? refreshDirty(r) : false;
    r.orig = c; r.key = c.name;
    if (!wasDirty) fillRow(r);          // không ghi đè khi admin đang gõ dở
    refreshDirty(r);
    r.pos.textContent = index + 1;
    r.up.disabled = index === 0; r.down.disabled = index === list.length - 1;
    if (body.children[index] !== r.tr) body.insertBefore(r.tr, body.children[index] || null);
  });
  for (const [name, r] of bossRows) if (!seen.has(name)) { r.tr.remove(); bossRows.delete(name); }
}

// Event delegation cho cả bảng boss.
$("bossConfigList").addEventListener("input", event => {
  const tr = event.target.closest("tr"), r = [...bossRows.values()].find(x => x.tr === tr);
  if (r) refreshDirty(r);
});
$("bossConfigList").addEventListener("click", event => {
  const btn = event.target.closest("button"); if (!btn || btn.disabled) return;
  const tr = btn.closest("tr"), r = [...bossRows.values()].find(x => x.tr === tr); if (!r) return;
  if (btn === r.up) moveBoss(r.key, -1);
  else if (btn === r.down) moveBoss(r.key, 1);
  else if (btn === r.update) updateBoss(r);
  else if (btn === r.del) deleteBoss(r.key);
});
$("bossConfigList").addEventListener("keydown", event => {
  if (event.key !== "Enter" || event.target.tagName !== "INPUT") return;
  const tr = event.target.closest("tr"), r = [...bossRows.values()].find(x => x.tr === tr);
  if (r && !r.update.disabled) updateBoss(r);
});

function readConfig(name, values) {
  return {
    name,
    durationMinutes: +values.durationMinutes, sosMinutes: +values.sosMinutes, blueMinutes: +values.blueMinutes,
    yellowMinutes: +values.yellowMinutes, redMinutes: +values.redMinutes
  };
}
function validateBoss(cfg, oldName) {
  if (!cfg.name || /[.#$\[\]\/]/.test(cfg.name)) return "Tên boss trống hoặc chứa ký tự không hợp lệ: . # $ [ ] /";
  if (cfg.name !== oldName && bossConfigs[cfg.name]) return "Tên boss này đã tồn tại.";
  if (FIELDS.some(f => !Number.isFinite(cfg[f]))) return "Vui lòng nhập đủ các thông số bằng số.";
  if (cfg.durationMinutes < 1 || cfg.redMinutes > cfg.yellowMinutes || cfg.yellowMinutes > cfg.durationMinutes || cfg.blueMinutes > cfg.durationMinutes || cfg.sosMinutes < 0 || cfg.blueMinutes < 0 || cfg.redMinutes < 0)
    return "Thông số không hợp lệ. Đỏ phải ≤ Vàng và các mốc không vượt thời gian hồi.";
  return "";
}

async function updateBoss(r) {
  const oldName = r.orig.name;
  const values = Object.fromEntries(FIELDS.map(f => [f, r.inputs[f].value]));
  const cfg = readConfig(r.name.value.trim(), values);
  const error = validateBoss(cfg, oldName);
  if (error) return bossStatus(error, true);
  r.update.disabled = true;
  const updates = {};
  cfg.order = r.orig.order ?? 0;
  updates[`bossConfigs/${cfg.name}`] = cfg;
  try {
    if (cfg.name !== oldName) {
      bossStatus("Đang đổi tên và chuyển dữ liệu boss...");
      updates[`bossConfigs/${oldName}`] = null;
      Object.entries(permissionsData).forEach(([uid, p]) => { if (p?.allowedBosses?.[oldName]) { updates[`users/${uid}/allowedBosses/${oldName}`] = null; updates[`users/${uid}/allowedBosses/${cfg.name}`] = true; } });
      const [timerSnap, colorSnap, logSnap] = await Promise.all([db.ref("timers").once("value"), db.ref("colors").once("value"), db.ref("logs").once("value")]);
      Object.entries(timerSnap.val() || {}).forEach(([id, value]) => { const boss = value?.boss || id.split("_").slice(1).join("_"); if (boss === oldName) { const channel = id.split("_")[0], newId = `${channel}_${cfg.name}`; updates[`timers/${id}`] = null; updates[`timers/${newId}`] = { ...value, boss: cfg.name }; } });
      Object.entries(colorSnap.val() || {}).forEach(([id, value]) => { const boss = value?.boss || id.split("_").slice(1).join("_"); if (boss === oldName) { const channel = id.split("_")[0], newId = `${channel}_${cfg.name}`; updates[`colors/${id}`] = null; updates[`colors/${newId}`] = typeof value === "object" ? { ...value, boss: cfg.name } : { active: true, boss: cfg.name }; } });
      Object.entries(logSnap.val() || {}).forEach(([key, value]) => { const boss = value?.boss || value?.id?.split("_").slice(1).join("_"); if (boss === oldName) { updates[`logs/${key}/boss`] = cfg.name; if (value.id) updates[`logs/${key}/id`] = `${value.id.split("_")[0]}_${cfg.name}`; } });
    }
    await db.ref().update(updates);
    bossStatus(cfg.name !== oldName ? `Đã đổi tên "${oldName}" thành "${cfg.name}" và chuyển dữ liệu.` : `Đã cập nhật boss "${cfg.name}".`);
  } catch (err) {
    console.error(err); refreshDirty(r);
    bossStatus("Không thể cập nhật. Kiểm tra quyền Admin trong Firebase Rules.", true);
  }
}

let moving = false;
async function moveBoss(name, direction) {
  if (moving) return;
  const list = orderedBosses(), i = list.findIndex(c => c.name === name), j = i + direction;
  if (i < 0 || j < 0 || j >= list.length) return;
  moving = true;
  [list[i], list[j]] = [list[j], list[i]];
  const updates = {};
  list.forEach((c, index) => { if (c.order !== index) updates[`bossConfigs/${c.name}/order`] = index; });
  try { await db.ref().update(updates); bossStatus(`Đã chuyển "${name}" ${direction < 0 ? "lên trên" : "xuống dưới"} (vị trí ${j + 1}).`); }
  catch (err) { console.error(err); bossStatus("Không thể đổi vị trí. Kiểm tra quyền Admin trong Firebase Rules.", true); }
  finally { moving = false; }
}

async function deleteBoss(name) {
  if (!bossConfigs[name]) return;
  if (!confirm(`Xóa boss ${name}? Các timer hiện có của boss này sẽ không còn hiển thị.`)) return;
  const remaining = orderedBosses().filter(c => c.name !== name), updates = { [`bossConfigs/${name}`]: null };
  remaining.forEach((c, i) => updates[`bossConfigs/${c.name}/order`] = i);
  try { await db.ref().update(updates); bossStatus(`Đã xóa boss "${name}" và chuẩn hóa lại thứ tự.`); }
  catch (err) { console.error(err); bossStatus("Không thể xóa. Kiểm tra quyền Admin trong Firebase Rules.", true); }
}

$("addBoss").onclick = async () => {
  const cfg = readConfig($("newBossName").value.trim(), {
    durationMinutes: $("newDuration").value, sosMinutes: $("newSos").value, blueMinutes: $("newBlue").value,
    yellowMinutes: $("newYellow").value, redMinutes: $("newRed").value
  });
  const error = validateBoss(cfg, "");
  if (error) return bossStatus(error, true);
  cfg.order = orderedBosses().length;     // boss mới nằm cuối, dùng mũi tên ▲ để đưa lên
  try {
    await db.ref(`bossConfigs/${cfg.name}`).set(cfg);
    $("newBossName").value = "";
    bossStatus(`Đã thêm boss "${cfg.name}" ở vị trí ${cfg.order + 1}. Dùng mũi tên ▲ ▼ để đổi vị trí.`);
  } catch (err) { console.error(err); bossStatus("Không thể thêm boss. Kiểm tra quyền Admin trong Firebase Rules.", true); }
};
$("newBossName").addEventListener("keydown", event => { if (event.key === "Enter") $("addBoss").click(); });

/* ======================= ĐIỀU HƯỚNG / GIAO DIỆN ======================= */
$("adminBack").onclick = () => location.href = "index.html";
$("adminLog").onclick = () => location.href = "log.html";
$("adminLogout").onclick = () => auth.signOut().then(() => location.replace("login.html"));
const themeToggle = $("themeToggle");
function applyTheme(mode) { document.body.classList.toggle("light", mode === "light"); themeToggle.textContent = mode === "light" ? "DARK MODE" : "LIGHT MODE"; }
applyTheme(localStorage.getItem("themeMode") || "dark");
themeToggle.onclick = () => { const mode = document.body.classList.contains("light") ? "dark" : "light"; localStorage.setItem("themeMode", mode); applyTheme(mode); };
