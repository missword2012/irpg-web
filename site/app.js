// IRPG 网页外壳（1.7.2 原版、反射镜版、欧皇版共用）
// - 本地/局域网：同目录下有打好补丁的 SWF 就直接用
// - 公网（GitHub Pages）：不托管游戏文件，第一次由玩家选择自己打好补丁的 SWF，存进本机 IndexedDB，之后直接玩
// - 存档就是 Ruffle 写在 localStorage 里的 SharedObject，这里提供导出/导入
// 页面在载入本文件前设置 window.IRPG_GAME_ID 选择游戏：没设是 1.7.2（根目录），"mirror" 是反射镜版（mirror/），"ouhuang" 是欧皇版（ouhuang/）
(() => {
  "use strict";

  // 两个游戏在同一个网站上（同一个 origin），localStorage、IndexedDB、Service Worker 缓存都是共用的，所以：
  // - 存档：反射镜版 / 欧皇版的 SWF 补丁分别把存档名改成了 mirror_* / ouhuang_*，这里按名字区分各自的存档
  // - 游戏文件：各用各的 IndexedDB 数据库
  const GAMES = {
    irpg: {
      label: "1.7.2 原版",
      swf: "InhureRPG_web.swf",
      db: "irpg-web",
      saveFormat: "irpg-web-save",
      saveFile: "irpg-save",
      saveNamePrefix: "",
      ruffleBase: "",
      sw: "sw.js",
      // 补丁版 SWF 里才有的字符串：root.Const.WebNAStr 是补丁加的方法名
      requireMarkers: [
        ["WebNAStr", "这个 SWF 没打网页版补丁（可能是 APK 里的原版），在浏览器里跑不起来。\n请用 web/tools/build.sh 生成的 InhureRPG_web.swf。"],
      ],
      rejectMarkers: [
        ["mirror_sodata", "这是反射镜版的游戏文件。请到反射镜版页面（网址后面加 mirror/）选择它。"],
        ["ouhuang_sodata", "这是欧皇版的游戏文件。请到欧皇版页面（网址后面加 ouhuang/）选择它。"],
      ],
    },
    mirror: {
      label: "反射镜版",
      swf: "MiyahoRPG64_web.swf",
      db: "irpg-mirror-web",
      saveFormat: "irpg-mirror-web-save",
      saveFile: "irpg-mirror-save",
      saveNamePrefix: "mirror_",
      ruffleBase: "../",
      sw: "../sw.js?game=mirror",
      requireMarkers: [
        ["WebNAStr", "这个 SWF 没打网页版补丁（可能是 APK 里的原版），在浏览器里跑不起来。\n请用 mirror/tools/build.sh 生成的 MiyahoRPG64_web.swf。"],
        ["mirror_sodata", "这是 1.7.2 原版的网页版文件，不是反射镜版。\n反射镜版请选择 mirror/tools/build.sh 生成的 MiyahoRPG64_web.swf；1.7.2 原版请回到上一级页面。"],
      ],
      rejectMarkers: [
        ["ouhuang_sodata", "这是欧皇版的游戏文件。请到欧皇版页面（网址后面加 ouhuang/）选择它。"],
      ],
    },
    ouhuang: {
      label: "欧皇版",
      swf: "MiyahoRPG64_ouhuang.swf",
      db: "irpg-ouhuang-web",
      saveFormat: "irpg-ouhuang-web-save",
      saveFile: "irpg-ouhuang-save",
      saveNamePrefix: "ouhuang_",
      ruffleBase: "../",
      sw: "../sw.js?game=ouhuang",
      requireMarkers: [
        ["WebNAStr", "这个 SWF 没打网页版补丁（可能是 APK 里的原版），在浏览器里跑不起来。\n请用 ouhuang/tools/build.sh 生成的 MiyahoRPG64_ouhuang.swf。"],
        ["ouhuang_sodata", "这是其他版本的游戏文件，不是欧皇版。\n欧皇版请选择 ouhuang/tools/build.sh 生成的 MiyahoRPG64_ouhuang.swf。"],
      ],
      rejectMarkers: [
        ["mirror_sodata", "这是反射镜版的游戏文件。请到反射镜版页面（网址后面加 mirror/）选择它。"],
      ],
    },
  };
  // 各游戏存档名的前缀（不带前缀的是 1.7.2）
  const SAVE_NAME_PREFIXES = Object.values(GAMES).map((g) => g.saveNamePrefix).filter(Boolean);
  const GAME = GAMES[window.IRPG_GAME_ID] || GAMES.irpg;

  const GAME_URL = GAME.swf;
  const DB_NAME = GAME.db;
  const DB_STORE = "files";
  const DB_KEY = "game.swf";
  const PENDING_IMPORT = GAME.db + ":pending-import";

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));
  const params = new URLSearchParams(location.search);

  let source = null; // { kind: "url", url } | { kind: "data", data: ArrayBuffer, name }
  let player = null;

  // ---------- 小工具 ----------

  let toastTimer = 0;
  function toast(msg, ms = 3000) {
    const el = $("#toast");
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, ms);
  }

  function showError(msg) {
    const el = $("#launcher-error");
    el.textContent = msg;
    el.hidden = !msg;
  }

  function mb(n) {
    return (n / 1048576).toFixed(1) + " MB";
  }

  // ---------- IndexedDB ----------

  function openDb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(DB_STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function dbOp(mode, fn) {
    const db = await openDb();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, mode);
        const req = fn(tx.objectStore(DB_STORE));
        tx.oncomplete = () => resolve(req && req.result);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  }

  const dbGet = (key) => dbOp("readonly", (s) => s.get(key));
  const dbPut = (key, val) => dbOp("readwrite", (s) => s.put(val, key));
  const dbDel = (key) => dbOp("readwrite", (s) => s.delete(key));

  // ---------- 游戏文件 ----------

  function indexOfBytes(hay, needle) {
    const first = needle[0];
    const last = hay.length - needle.length;
    outer: for (let i = hay.indexOf(first); i !== -1 && i <= last; i = hay.indexOf(first, i + 1)) {
      for (let j = 1; j < needle.length; j++) {
        if (hay[i + j] !== needle[j]) continue outer;
      }
      return i;
    }
    return -1;
  }

  // 返回错误信息；没问题返回空字符串
  function checkSwf(buf) {
    const bytes = new Uint8Array(buf);
    if (bytes.length < 8) return "文件太小，不是游戏文件。";
    const sig = String.fromCharCode(bytes[0], bytes[1], bytes[2]);
    if (sig !== "FWS" && sig !== "CWS" && sig !== "ZWS") {
      return `这不是 SWF 文件。请选择打好补丁的 ${GAME_URL}。`;
    }
    if (sig === "FWS") {
      const has = (s) => indexOfBytes(bytes, new TextEncoder().encode(s)) !== -1;
      for (const [marker, msg] of GAME.rejectMarkers) {
        if (has(marker)) return msg;
      }
      for (const [marker, msg] of GAME.requireMarkers) {
        if (!has(marker)) return msg;
      }
    }
    return "";
  }

  async function hasLocalGameFile() {
    try {
      const res = await fetch(GAME_URL, { method: "HEAD", cache: "no-store" });
      return res.ok;
    } catch (e) {
      return false;
    }
  }

  async function saveGameFile(file) {
    const data = await file.arrayBuffer();
    const err = checkSwf(data);
    if (err) throw new Error(err);
    await dbPut(DB_KEY, { name: file.name, size: data.byteLength, savedAt: Date.now(), data });
    if (navigator.storage && navigator.storage.persist) {
      navigator.storage.persist().catch(() => {});
    }
    return data;
  }

  // ---------- 语言 ----------

  // 只在第一次进游戏（还没有存档）时决定默认语言；之后以游戏里的设置为准
  function gameLang() {
    const want = params.get("lang");
    const list = want ? [want] : (navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || "en"]);
    for (const raw of list) {
      const l = String(raw).toLowerCase();
      if (l.startsWith("ja")) return "ja";
      if (l === "zh-tw" || l === "zh-hk" || l === "zh-mo" || l.startsWith("zh-hant")) return "zh-TW";
      if (l.startsWith("zh")) return "zh-CN";
      if (l.startsWith("ko")) return "ko";
      if (l.startsWith("es")) return "es";
      if (l.startsWith("id") || l.startsWith("in")) return "id";
      if (l.startsWith("en")) return "en";
    }
    return "en";
  }

  // ---------- 存档 ----------

  // Ruffle 把 SharedObject 存成 localStorage["#<主机名>/<路径>/<名字>"]
  function savePrefix() {
    return "#" + location.hostname;
  }

  // 按存档名（最后一个 / 之后）判断是不是本游戏的存档
  function isOwnSave(suffix) {
    const name = suffix.slice(suffix.lastIndexOf("/") + 1);
    if (GAME.saveNamePrefix) return name.startsWith(GAME.saveNamePrefix);
    return !SAVE_NAME_PREFIXES.some((p) => name.startsWith(p));
  }

  function saveKeys() {
    const prefix = savePrefix();
    return Object.keys(localStorage).filter((k) => k.startsWith(prefix + "/") && isOwnSave(k.slice(prefix.length)));
  }

  function exportSave() {
    const keys = saveKeys();
    if (!keys.length) {
      const prefix = savePrefix();
      const other = Object.keys(localStorage)
        .filter((k) => k.startsWith(prefix + "/") && !isOwnSave(k.slice(prefix.length)))
        .map((k) => k.slice(k.lastIndexOf("/") + 1));
      if (other.length) {
        toast(`当前页面是「${GAME.label}」，浏览器里只有其他版本的存档（${other.slice(0, 3).join("、")}）。请到对应版本的页面导出。`, 8000);
      } else {
        toast(`这个浏览器里还没有「${GAME.label}」的存档。请确认：① 在玩这个游戏的同一个浏览器、同一网址打开本页（当前 ${location.host}）；② 已经进入过游戏（进地图后会自动存档）；③ 不是无痕窗口或清除过站点数据。手机和电脑的存档不互通。`, 10000);
      }
      return;
    }
    const prefix = savePrefix();
    const items = {};
    for (const k of keys) items[k.slice(prefix.length)] = localStorage.getItem(k);
    const payload = {
      format: GAME.saveFormat,
      version: 1,
      exportedAt: new Date().toISOString(),
      from: location.host,
      items,
    };
    const blob = new Blob([JSON.stringify(payload)], { type: "application/json" });
    const d = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const name = `${GAME.saveFile}-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.json`;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    toast("已导出存档：" + name);
  }

  async function importSave(file) {
    let payload;
    try {
      payload = JSON.parse(await file.text());
    } catch (e) {
      toast("存档文件读不出来（不是 JSON）。");
      return;
    }
    if (payload && payload.format !== GAME.saveFormat && Object.values(GAMES).some((g) => g.saveFormat === payload.format)) {
      toast("这是其他版本的存档，不能在这个页面导入。请到对应版本的页面导入。", 5000);
      return;
    }
    if (!payload || payload.format !== GAME.saveFormat || !payload.items || typeof payload.items !== "object") {
      toast("这不是 IRPG 网页版导出的存档。");
      return;
    }
    const names = Object.keys(payload.items).filter((k) => k.startsWith("/") && isOwnSave(k) && typeof payload.items[k] === "string");
    if (!names.length) {
      toast("存档文件是空的。");
      return;
    }
    if (!confirm("导入会覆盖这个浏览器里的当前存档，确定吗？")) return;
    // 先记下来，重新载入后、Ruffle 启动前再写进去，避免正在运行的游戏退出时把旧存档写回去
    sessionStorage.setItem(PENDING_IMPORT, JSON.stringify(names.reduce((o, k) => (o[k] = payload.items[k], o), {})));
    reloadPage();
  }

  function applyPendingImport() {
    const raw = sessionStorage.getItem(PENDING_IMPORT);
    if (!raw) return;
    sessionStorage.removeItem(PENDING_IMPORT);
    const items = JSON.parse(raw);
    const prefix = savePrefix();
    for (const k of saveKeys()) localStorage.removeItem(k);
    for (const [suffix, value] of Object.entries(items)) localStorage.setItem(prefix + suffix, value);
    toast("存档已导入。");
  }

  // ---------- 播放器 ----------

  function loadRuffle() {
    if (window.RufflePlayer && window.RufflePlayer.newest) return Promise.resolve();
    window.RufflePlayer = window.RufflePlayer || {};
    window.RufflePlayer.config = {
      polyfills: false,
      publicPath: new URL(GAME.ruffleBase + "ruffle/", location.href).href,
    };
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = GAME.ruffleBase + "ruffle/ruffle.js";
      s.onload = () => resolve();
      s.onerror = () => reject(new Error("Ruffle 加载失败"));
      document.head.appendChild(s);
    });
  }

  async function startGame() {
    $("#start-btn").disabled = true;
    try {
      await loadRuffle();
    } catch (e) {
      showError(e.message);
      $("#start-btn").disabled = false;
      return;
    }
    $("#launcher").hidden = true;
    $("#menu-btn").hidden = false;

    player = window.RufflePlayer.newest().createPlayer();
    window.__player = player;
    $("#stage").appendChild(player);
    player.addEventListener("blur", releaseMoveKeys);

    const options = {
      autoplay: "on",
      unmuteOverlay: "hidden",
      splashScreen: false,
      contextMenu: "off",
      letterbox: "off",
      backgroundColor: "#000000",
      // allowNetworking 必须是 "all"：设成 "none" 时 Ruffle 的 SharedObject 会抛 SecurityError（踩坑笔记第 24 条）
      // 联网已经在 SWF 补丁里关掉了；这里再禁止游戏打开外部链接（分享、商店、隐私政策）
      allowNetworking: "all",
      openUrlMode: "deny",
      warnOnUnsupportedContent: false,
      playerRuntime: "flashPlayer",
      logLevel: "error",
      parameters: { lang: gameLang() },
    };
    try {
      if (source.kind === "url") {
        await player.load({ ...options, url: source.url });
      } else {
        await player.load({ ...options, data: source.data, swfFileName: GAME_URL });
      }
    } catch (e) {
      showError("游戏载入失败：" + (e && e.message ? e.message : e));
    }
    focusPlayer();
  }

  // 方向键 / WASD 只有游戏获得焦点时才收得到：载入后、关掉菜单后把焦点还给游戏
  function focusPlayer() {
    if (player && $("#menu").hidden) {
      try {
        player.focus({ preventScroll: true });
      } catch (e) {}
    }
  }

  // [code, key]
  const MOVE_KEY_LIST = [
    ["ArrowLeft", "ArrowLeft"], ["ArrowRight", "ArrowRight"], ["ArrowUp", "ArrowUp"], ["ArrowDown", "ArrowDown"],
    ["KeyW", "w"], ["KeyA", "a"], ["KeyS", "s"], ["KeyD", "d"],
  ];
  const MOVE_KEYS = new Set(MOVE_KEY_LIST.map(([code]) => code));

  // 游戏失去焦点时，松开按键的 keyup 送不到游戏，主角会一直走下去：这时替它把移动键全部松开
  function releaseMoveKeys() {
    if (!player) return;
    for (const [code, key] of MOVE_KEY_LIST) {
      player.dispatchEvent(new KeyboardEvent("keyup", { key, code, bubbles: true }));
    }
  }

  function bindMoveKeys() {
    // 焦点不在游戏上时（比如刚点过右上角 ⋯）按方向键：把焦点交回游戏，按住的键随后的重复事件就能送到游戏
    window.addEventListener("keydown", (ev) => {
      if (!player || !MOVE_KEYS.has(ev.code) || !$("#menu").hidden) return;
      if (document.activeElement === player) return;
      const tag = document.activeElement && document.activeElement.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      ev.preventDefault();
      focusPlayer();
    });
    window.addEventListener("blur", releaseMoveKeys);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) releaseMoveKeys();
    });
  }

  function toggleFullscreen() {
    const doc = document;
    const el = doc.documentElement;
    const isFs = doc.fullscreenElement || doc.webkitFullscreenElement;
    try {
      if (isFs) {
        (doc.exitFullscreen || doc.webkitExitFullscreen).call(doc);
      } else if (el.requestFullscreen || el.webkitRequestFullscreen) {
        (el.requestFullscreen || el.webkitRequestFullscreen).call(el);
      } else {
        toast("这个浏览器不支持全屏。iPhone 上可以用「添加到主屏幕」全屏玩。", 5000);
      }
    } catch (e) {
      toast("无法切换全屏。");
    }
  }

  function reloadPage() {
    if (player) {
      player.remove();
      player = null;
    }
    setTimeout(() => location.reload(), 200);
  }

  // ---------- 界面 ----------

  function bindUi() {
    $("#start-btn").addEventListener("click", startGame);

    $("#pick-input").addEventListener("change", async (ev) => {
      const file = ev.target.files && ev.target.files[0];
      ev.target.value = "";
      if (!file) return;
      showError("");
      $("#launcher-status").textContent = `正在读取 ${file.name}（${mb(file.size)}）…`;
      try {
        const data = await saveGameFile(file);
        source = { kind: "data", data, name: file.name };
        $("#launcher-status").textContent = `已保存游戏文件：${file.name}（${mb(data.byteLength)}）。以后打开这个网页就能直接玩。`;
        $("#pick-area").hidden = true;
        $("#start-btn").hidden = false;
      } catch (e) {
        $("#launcher-status").textContent = "还没有游戏文件。";
        showError(e.message);
      }
    });

    $("#menu-btn").addEventListener("click", () => {
      $("#menu").hidden = !$("#menu").hidden;
      focusPlayer();
    });
    bindMoveKeys();

    for (const el of $$("[data-act]")) {
      const act = el.dataset.act;
      if (el.tagName === "INPUT") {
        el.addEventListener("change", async (ev) => {
          const file = ev.target.files && ev.target.files[0];
          ev.target.value = "";
          if (!file) return;
          if (act === "import") {
            await importSave(file);
          } else if (act === "replace") {
            try {
              await saveGameFile(file);
              toast("游戏文件已更换，正在重新载入…");
              reloadPage();
            } catch (e) {
              toast(e.message, 6000);
            }
          }
        });
      } else {
        el.addEventListener("click", async () => {
          if (act === "export") exportSave();
          else if (act === "fullscreen") {
            toggleFullscreen();
            $("#menu").hidden = true;
            focusPlayer();
          }
          else if (act === "close-menu") {
            $("#menu").hidden = true;
            focusPlayer();
          }
          else if (act === "forget") {
            if (!confirm("删除这个浏览器里保存的游戏文件？存档不受影响。")) return;
            await dbDel(DB_KEY);
            reloadPage();
          }
        });
      }
    }
  }

  function registerServiceWorker() {
    if (!("serviceWorker" in navigator)) return;
    const local = location.hostname === "localhost" || location.hostname === "127.0.0.1";
    // 本机开发时默认不启用，免得缓存住旧文件；加 ?sw=1 可以测试
    const enabled = local ? params.get("sw") === "1" : location.protocol === "https:";
    if (!enabled) return;
    navigator.serviceWorker.register(GAME.sw, { scope: "./" }).catch(() => {});
  }

  async function boot() {
    bindUi();
    applyPendingImport();
    registerServiceWorker();

    const launcher = $("#launcher");
    const status = $("#launcher-status");
    launcher.hidden = false;

    // ?nolocal=1：本机测试"公网模式"（忽略同目录的 SWF，走选择文件 / IndexedDB）
    if (params.get("nolocal") !== "1" && await hasLocalGameFile()) {
      source = { kind: "url", url: GAME_URL };
      status.textContent = "已找到游戏文件（本机服务器）。";
      $("#start-btn").hidden = false;
      return;
    }

    let rec = null;
    try {
      rec = await dbGet(DB_KEY);
    } catch (e) {
      showError("这个浏览器不能保存文件（可能是无痕模式）。每次都需要重新选择游戏文件。");
    }
    if (rec && rec.data) {
      source = { kind: "data", data: rec.data, name: rec.name };
      status.textContent = `游戏文件：${rec.name}（${mb(rec.size)}），保存于 ${new Date(rec.savedAt).toLocaleString()}`;
      $("#start-btn").hidden = false;
    } else {
      status.textContent = "还没有游戏文件。";
      $("#pick-area").hidden = false;
    }
  }

  boot();
})();
