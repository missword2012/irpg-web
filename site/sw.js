// 离线缓存：外壳文件走"先网络、失败用缓存"，Ruffle 文件走"先缓存"（文件名带哈希，版本固定）。
// 游戏文件本身在 IndexedDB 里，不经过这里。
// 1.7.2（根目录，注册 sw.js）、反射镜版（mirror/，注册 sw.js?game=mirror，scope 是 mirror/）、
// 欧皇版（ouhuang/，注册 sw.js?game=ouhuang，scope 是 ouhuang/）共用这个脚本，
// 各用各的缓存。同一个网站下缓存存储是共用的，所以只清理自己名下的旧版本。
const GAME_PARAM = new URL(self.location.href).searchParams.get("game");
const GAME = GAME_PARAM === "mirror" || GAME_PARAM === "ouhuang" ? GAME_PARAM : "irpg";
const CACHE_PREFIX = GAME === "mirror" ? "irpg-mirror-web-" : (GAME === "ouhuang" ? "irpg-ouhuang-web-" : "irpg-web-");
const VERSION = CACHE_PREFIX + "v2";
// 路径相对本脚本（站点根目录）
const COMMON = ["app.js", "app.css", "icon.svg", "icon-192.png", "icon-512.png", "icon-180.png", "ruffle/ruffle.js"];
const SHELL = GAME === "mirror"
  ? ["mirror/", "mirror/index.html", "mirror/manifest.webmanifest", ...COMMON]
  : GAME === "ouhuang"
    ? ["ouhuang/", "ouhuang/index.html", "ouhuang/manifest.webmanifest", ...COMMON]
    : ["./", "index.html", "manifest.webmanifest", ...COMMON];
const FALLBACK = GAME === "mirror" ? "mirror/index.html" : (GAME === "ouhuang" ? "ouhuang/index.html" : "index.html");

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(VERSION).then((cache) => Promise.all(SHELL.map((u) => cache.add(u).catch(() => {}))))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(
      keys.filter((k) => k.startsWith(CACHE_PREFIX) && k !== VERSION).map((k) => caches.delete(k))
    ))
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  if (url.pathname.endsWith(".swf")) return;

  if (url.pathname.includes("/ruffle/")) {
    event.respondWith(
      caches.open(VERSION).then((cache) => cache.match(req).then((hit) => hit || fetch(req).then((res) => {
        if (res.ok) cache.put(req, res.clone());
        return res;
      })))
    );
    return;
  }

  event.respondWith(
    fetch(req).then((res) => {
      if (res.ok) {
        const copy = res.clone();
        caches.open(VERSION).then((c) => c.put(req, copy));
      }
      return res;
    }).catch(() => caches.open(VERSION).then((cache) =>
      cache.match(req).then((hit) => hit || cache.match(FALLBACK))
    ))
  );
});
