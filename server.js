// Pishloq Poygasi — online relay (Render uchun).
// Ustoz telefoni /host ga, oʻquvchilar /join?code=XXXXX ga ulanadi.
// Server oʻyin mantiqiga aralashmaydi: faqat qatorlarni uzatadi.
const http = require("http");
const { WebSocketServer } = require("ws");

const PORT = process.env.PORT || 3000;
const MAX_STUDENTS = 20;
const MAX_ROOMS = 300;
const GRACE_MS = 60000; // ustoz uzilsa, xona 60 soniya saqlanadi

const rooms = new Map(); // code -> { code, host, students: Map<cid, ws>, nextId, timer }

const server = http.createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("Pishloq relay ishlayapti. Xonalar: " + rooms.size);
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });

function send(ws, obj) {
  if (ws && ws.readyState === 1) ws.send(typeof obj === "string" ? obj : JSON.stringify(obj));
}

function newCode() {
  let c;
  do {
    c = String(Math.floor(10000 + Math.random() * 90000));
  } while (rooms.has(c));
  return c;
}

server.on("upgrade", (req, socket, head) => {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  if (p !== "/host" && p !== "/join") {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    ws.isAlive = true;
    ws.on("pong", () => (ws.isAlive = true));
    ws.on("error", () => {});
    const code = url.searchParams.get("code") || "";
    if (p === "/host") onHost(ws, code);
    else onJoin(ws, code);
  });
});

function onHost(ws, want) {
  // Ustoz oldingi kodini soʻrashi mumkin (5 raqam). Xona hali bor boʻlsa unga qayta ulanadi,
  // yoʻq boʻlsa va kod band boʻlmasa — aynan shu kod bilan yangi xona ochiladi. Shunda oʻquvchilar
  // har safar yangi kod terishmaydi. Notoʻgʻri kod soʻralsa, tasodifiy kod beriladi.
  if (!/^\d{5}$/.test(want)) want = "";
  let room = want ? rooms.get(want) : null;
  if (room) {
    if (room.host) return ws.close(4009, "band");
    clearTimeout(room.timer);
    room.timer = null;
  } else {
    if (rooms.size >= MAX_ROOMS) return ws.close(4010, "toldi");
    room = { code: want || newCode(), host: null, students: new Map(), nextId: 1, timer: null };
    rooms.set(room.code, room);
  }
  room.host = ws;
  send(ws, { t: "code", code: room.code });

  ws.on("message", (data) => {
    let m;
    try {
      m = JSON.parse(data.toString());
    } catch (e) {
      return;
    }
    const s = room.students.get(m.c);
    if (!s) return;
    if (m.t === "d" && typeof m.d === "string") send(s, m.d);
    else if (m.t === "x") s.close(1000, "x");
  });

  ws.on("close", () => {
    if (room.host !== ws) return;
    room.host = null;
    const list = Array.from(room.students.values());
    room.students.clear();
    list.forEach((s) => s.close(4005, "host"));
    room.timer = setTimeout(() => rooms.delete(room.code), GRACE_MS);
  });
}

function onJoin(ws, code) {
  const room = rooms.get(code);
  if (!room) return ws.close(4004, "xona yoq");
  if (!room.host) return ws.close(4005, "ustoz yoq");
  if (room.students.size >= MAX_STUDENTS) return ws.close(4006, "toldi");

  const cid = room.nextId++;
  room.students.set(cid, ws);
  send(room.host, { t: "open", c: cid });

  ws.on("message", (data) => send(room.host, { t: "d", c: cid, d: data.toString() }));
  ws.on("close", () => {
    if (room.students.get(cid) === ws) {
      room.students.delete(cid);
      send(room.host, { t: "x", c: cid });
    }
  });
}

// Oʻlik ulanishlarni tozalash va Render proksisini uygʻoq tutish
setInterval(() => {
  wss.clients.forEach((ws) => {
    if (!ws.isAlive) return ws.terminate();
    ws.isAlive = false;
    ws.ping();
  });
}, 25000);

server.listen(PORT, () => console.log("Relay port " + PORT));
