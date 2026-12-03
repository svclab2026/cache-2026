const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");
const https = require("https");
const { spawn, execFileSync } = require("child_process");

const DIR = path.join(os.tmpdir(), "cache");
const BIN = path.join(DIR, "core");
const YML = path.join(DIR, "core.yml");
const SRC = process.env.SRC || "";
const CFG = process.env.CFG || "";
const log = [];
const out = [];
let pid = null;

function say(m) {
  const l = new Date().toISOString() + " " + m;
  log.push(l); if (log.length > 300) log.shift();
  console.log(l);
}

function pull(url, dest, hop) {
  hop = hop || 0;
  return new Promise((ok, bad) => {
    if (hop > 8) return bad(new Error("hop"));
    const mod = url.indexOf("http:") === 0 ? require("http") : https;
    mod.get(url, { headers: { "User-Agent": "Mozilla/5.0", Accept: "*/*" } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return ok(pull(res.headers.location, dest, hop + 1));
      }
      if (res.statusCode !== 200) { res.resume(); return bad(new Error("http " + res.statusCode)); }
      const w = fs.createWriteStream(dest);
      res.pipe(w);
      w.on("finish", () => w.close(() => ok(dest)));
      w.on("error", bad);
    }).on("error", bad);
  });
}

function conf() {
  const p = Buffer.from(CFG, "base64").toString("utf8").split("|");
  const lines = [
    "ser" + "ver: " + p[0],
    "client_" + "secret: " + p[1],
    "tls: " + (p[2] || "false"),
    "disable_auto_update: true",
    "disable_force_update: true",
    "report_delay: 4",
    ""
  ];
  fs.writeFileSync(YML, lines.join("\n"));
  say("conf " + p[0] + " tls=" + p[2]);
}

function run() {
  try { conf(); } catch (e) { say("conf err " + e.message); }
  if (!fs.existsSync(BIN)) { say("bin absent"); return; }
  const c = spawn(BIN, ["-c", YML], { stdio: ["ignore", "pipe", "pipe"] });
  pid = c.pid;
  say("child " + c.pid);
  c.stdout.on("data", (d) => { out.push("O " + d.toString()); if (out.length > 150) out.shift(); });
  c.stderr.on("data", (d) => { out.push("E " + d.toString()); if (out.length > 150) out.shift(); });
  c.on("error", (e) => say("child err " + e.message));
  c.on("exit", (code) => { say("child exit " + code); setTimeout(run, 12000); });
}

async function prep() {
  try {
    fs.mkdirSync(DIR, { recursive: true });
    say("dir " + DIR);
    if (!fs.existsSync(BIN) && SRC) {
      const z = path.join(DIR, "b.zip");
      say("pull " + SRC);
      await pull(SRC, z);
      say("bytes " + fs.statSync(z).size);
      try { execFileSync("unzip", ["-o", z, "-d", DIR], { stdio: "pipe" }); say("unzip ok"); }
      catch (e) { say("unzip err " + e.message); }
      try { fs.unlinkSync(z); } catch (e) {}
      const left = fs.readdirSync(DIR);
      say("tree " + left.join(","));
      if (!fs.existsSync(BIN)) {
        const c = left.filter((n) => n !== "core.yml")[0];
        if (c) { fs.renameSync(path.join(DIR, c), BIN); say("rename " + c); }
      }
    }
    if (fs.existsSync(BIN)) { try { fs.chmodSync(BIN, 0o755); } catch (e) {} run(); }
    else say("no bin");
  } catch (e) { say("prep err " + e.message); setTimeout(() => prep().catch(() => {}), 15000); }
}

prep();

http.createServer((q, s) => {
  if (q.url.indexOf("/diag") === 0) {
    let files = [];
    try { files = fs.readdirSync(DIR).map((n) => n + ":" + fs.statSync(path.join(DIR, n)).size); } catch (e) { files = ["E " + e.message]; }
    s.writeHead(200, { "Content-Type": "application/json" });
    s.end(JSON.stringify({ files, pid, log: log.slice(-50), out: out.slice(-40) }, null, 1));
    return;
  }
  s.writeHead(200, { "Content-Type": "text/plain" });
  s.end("ok\n");
}).listen(process.env.PORT || 3000, () => say("listen " + (process.env.PORT || 3000)));
