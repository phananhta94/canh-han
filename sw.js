// Service worker của Canh Hạn: mở app tức thì từ bản lưu trong máy (cả khi mất mạng), bản mới tải ngầm.
// Đổi VERSION mỗi lần sửa sw.js; index.html tự cập nhật ngầm, không cần đổi VERSION.
const VERSION = "canh-han-v11-3"; // v11-3: logo mới
const ICONS = "canh-han-logo"; // logo dịch vụ (Google Favicon, logo ngân hàng VietQR), giữ qua các phiên bản
const SHELL = ["./", "index.html", "manifest.json", "icon-192.png", "icon-512.png", "apple-touch-icon.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k !== ICONS).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

/* Tải index.html mới về cache. Khác bản đang chạy thì báo app (app hiện "Có bản mới"). */
let dangTai = null;
function capNhatTrang() {
  if (dangTai) return dangTai;
  dangTai = (async () => {
    const res = await fetch("index.html", { cache: "no-cache", credentials: "same-origin" });
    if (!res.ok) return;
    const c = await caches.open(VERSION);
    const cu = await c.match("index.html");
    const [moi, cuText] = await Promise.all([res.clone().text(), cu ? cu.text() : Promise.resolve("")]);
    if (moi === cuText) return;
    await c.put("index.html", res);
    if (cu) (await self.clients.matchAll({ type: "window" })).forEach((w) => w.postMessage({ type: "ban-moi" }));
  })().catch(() => {}).finally(() => { dangTai = null; });
  return dangTai;
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // Logo dịch vụ: lấy bản lưu trước, chưa có thì tải và lưu. Mất mạng mà chưa có thì app hiện emoji.
  if ((url.hostname === "www.google.com" && url.pathname === "/s2/favicons") || url.hostname === "cdn.vietqr.io") {
    e.respondWith(caches.open(ICONS).then(async (c) => {
      const hit = await c.match(req.url);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok || res.type === "opaque") c.put(req.url, res.clone());
      return res;
    }));
    return;
  }
  // Không đụng tới lệnh gọi backend (script.google.com) hay bất kỳ trang ngoài nào khác.
  if (url.origin !== self.location.origin) return;

  if (req.mode === "navigate" || url.pathname.endsWith("/index.html")) {
    // Trang chính: mở ngay bản đã lưu (không chờ mạng), đồng thời tải bản mới ngầm cho lần mở sau.
    e.respondWith(caches.match("index.html").then((hit) => {
      if (hit) { e.waitUntil(capNhatTrang()); return hit; }
      return fetch(req.url, { cache: "no-cache", credentials: "same-origin" }).then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put("index.html", copy)); }
        return res;
      });
    }));
    return;
  }
  e.respondWith(caches.match(req).then((hit) => hit || fetch(req)));
});

// App mở lại từ nền (không tải lại trang) cũng nhờ kiểm tra bản mới.
self.addEventListener("message", (e) => { if (e.data && e.data.type === "kiem-tra") e.waitUntil(capNhatTrang()); });

// Thông báo đẩy từ push/worker.mjs. Luôn hiện thông báo (iPhone sẽ khóa push nếu nhận mà không hiện).
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { body: e.data ? e.data.text() : "" }; }
  // Số trên biểu tượng app = việc đến hạn/quá hạn (iPhone: chỉ khi app đã thêm vào Màn hình chính).
  const soBadge = typeof d.badge === "number" && self.navigator.setAppBadge
    ? (d.badge > 0 ? self.navigator.setAppBadge(d.badge) : self.navigator.clearAppBadge()).catch(() => {})
    : Promise.resolve();
  e.waitUntil(Promise.all([soBadge, self.registration.showNotification(d.title || "Canh Hạn", {
    body: d.body || "Có việc sắp tới hạn. Mở app để xem.",
    tag: d.tag || "canh-han",
    icon: "icon-192.png",
    badge: "icon-192.png",
    data: { url: d.url || "./", itemId: (d.data && d.data.itemId) || d.itemId || "" },
  })]));
});

// Bấm vào thông báo: mở app (hoặc đưa cửa sổ đang mở lên trước).
// Thông báo của một mục (có itemId): app đang chạy thì nhận tin OPEN_ITEM, app đóng thì mở ./?open=<id> → Chi tiết mục đó.
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const d = e.notification.data || {}, id = String(d.itemId || "");
  const target = new URL(id ? "./?open=" + encodeURIComponent(id) : d.url || "./", self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    for (const c of list) if (c.url.startsWith(self.registration.scope) && "focus" in c) {
      if (id) c.postMessage({ type: "OPEN_ITEM", id });
      return Promise.resolve(c.focus()).catch(() => self.clients.openWindow(target));
    }
    return self.clients.openWindow(target);
  }));
});
