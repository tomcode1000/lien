// Renders docs/assets/cover.png (1200x675 at 2x) from the site's design system, with headless Chrome.
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const I = JSON.parse(readFileSync(new URL("../docs/assets/icons.json", import.meta.url), "utf8"));
const row = (icon, title, detail, badge, cls = "", active = false) => `
  <div class="item${active ? " active" : ""}"><span class="ic">${I[icon]}</span>
    <span class="tx"><b>${title}</b><i>${detail}</i></span><span class="badge ${cls}">${badge}</span></div>`;
const html = `<!doctype html><html><head><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Geist+Mono:wght@400&display=swap" rel="stylesheet">
<style>
*{box-sizing:border-box;margin:0}
html,body{width:1200px;height:675px;overflow:hidden;background:#040506;color:#fff;font-family:Inter,system-ui,sans-serif;-webkit-font-smoothing:antialiased;font-feature-settings:"calt","kern","liga","ss03"}
.art{position:absolute;inset:0;overflow:hidden}
.glow{position:absolute;width:1100px;height:900px;left:420px;top:-160px;background:radial-gradient(closest-side,rgba(4,63,150,.62),rgba(6,18,37,.22) 62%,transparent 82%)}
.bar{position:absolute;height:110px;width:820px;border-radius:999px;filter:blur(52px)}
.b1{left:430px;top:150px;transform:rotate(-16deg);background:linear-gradient(90deg,transparent,#ff6363,transparent);opacity:.55}
.b2{left:560px;top:420px;transform:rotate(-16deg);background:linear-gradient(90deg,transparent,#63a1ff,transparent);opacity:.32}
.vignette{position:absolute;inset:0;background:linear-gradient(90deg,#040506 0%,rgba(4,5,6,.92) 34%,rgba(4,5,6,0) 60%)}
.brand{position:absolute;left:72px;top:64px;display:flex;align-items:center;gap:12px;font-size:20px;font-weight:600;letter-spacing:.01em}
.mark{width:16px;height:16px;border-radius:3px;background:#ff6363;transform:rotate(45deg);box-shadow:0 0 22px rgba(255,99,99,.55)}
.copy{position:absolute;left:72px;top:176px;width:500px}
h1{font-size:66px;line-height:1.02;font-weight:400;letter-spacing:.004em}
.sub{margin-top:22px;font-size:20px;line-height:1.5;color:#9c9c9d;max-width:440px}
.pill{position:absolute;left:72px;bottom:64px;display:flex;align-items:center;gap:10px;font:400 13px/1 "Geist Mono",monospace;letter-spacing:.02em;color:#6a6b6c}
.dot{width:8px;height:8px;border-radius:99px;background:#59d499;box-shadow:0 0 12px rgba(89,212,153,.8)}
.win{position:absolute;left:612px;top:128px;width:528px;background:rgba(7,8,10,.9);border-radius:16px;overflow:hidden;
 box-shadow:rgba(255,255,255,.1) 0 1px 0 0 inset,rgba(0,0,0,.5) 0 40px 70px 0,rgba(3,15,129,.12) 0 4px 30px 0,rgba(255,255,255,.07) 0 0 0 1px inset}
.bar2{display:flex;align-items:center;gap:12px;padding:18px 20px;border-bottom:1px solid #1d1e21;color:#6a6b6c}
.bar2 .q{color:#fff;font-size:18px}.bar2 .qd{font-size:15px;flex:1}
.kbd{font-size:12px;color:#9c9c9d;background:#1b1c1e;border-radius:6px;padding:4px 8px;box-shadow:rgba(255,255,255,.08) 0 1px 0 0 inset;display:inline-flex;align-items:center}
.list{padding:8px}.lab{font-size:12px;color:#6a6b6c;font-weight:500;padding:8px 10px 6px}
.item{display:grid;grid-template-columns:auto 1fr auto;align-items:center;gap:14px;padding:11px 10px;border-radius:9px}
.item.active{background:rgba(255,255,255,.065);box-shadow:rgba(255,255,255,.05) 0 1px 0 0 inset}
.ic{width:34px;height:34px;border-radius:99px;display:grid;place-items:center;background:#1b1c1e;color:#e6e6e6;box-shadow:rgba(255,255,255,.08) 0 1px 0 0 inset}
.tx{display:grid;gap:2px}.tx b{font-size:15px;font-weight:500}.tx i{font-style:normal;font-size:13px;color:#6a6b6c}
.badge{font-size:12px;font-weight:500;padding:4px 9px;border-radius:6px}
.ok{color:#59d499;background:rgba(89,212,153,.1)}.warn{color:#ff6363;background:rgba(255,99,99,.12)}
.foot{display:flex;justify-content:space-between;align-items:center;padding:14px 20px;border-top:1px solid #1d1e21;background:rgba(255,255,255,.015);font-size:13.5px}
.v{display:flex;align-items:center;gap:8px;color:#ffb4b4}.keys{color:#6a6b6c;display:flex;gap:8px;align-items:center}
</style></head><body>
<div class="art"><div class="glow"></div><div class="bar b1"></div><div class="bar b2"></div><div class="vignette"></div></div>
<div class="brand"><span class="mark"></span>Lien</div>
<div class="copy"><h1>Finance an<br>invoice once.</h1>
<p class="sub">The money moves only when the supplier pledged it, the customer confirmed it, and no one financed it before.</p></div>
<div class="pill"><span class="dot"></span>Post-quantum (ML-DSA-87) | live on QoreChain testnet</div>
<div class="win">
 <div class="bar2">${I.Search}<span class="q">INV-4472</span><span class="qd">1 QOR advance to lender B</span><span class="kbd">Lien</span></div>
 <div class="list"><div class="lab">Checks</div>
 ${row("FileSignature", "Supplier's pledge", "ML-DSA-87, checked by pqcVerify", "Valid", "ok")}
 ${row("UserCheck", "Customer's confirmation", "Signed with the customer's own key", "Valid", "ok")}
 ${row("Fingerprint", "Earlier financing", "Lender A funded it at 13:39 UTC", "Found", "warn", true)}
 </div>
 <div class="foot"><span class="v">${I.ShieldAlert.replace('width="18" height="18"', 'width="16" height="16"')}Pledged twice. Lender B refunded.</span><span class="keys">Fund <span class="kbd">${I.CornerDownLeft.replace('width="18" height="18"', 'width="12" height="12"')}</span></span></div>
</div></body></html>`;
const htmlPath = new URL("../docs/assets/cover.html", import.meta.url);
writeFileSync(htmlPath, html);
const out = fileURLToPath(new URL("../docs/assets/cover.png", import.meta.url));
execFileSync("C:/Program Files/Google/Chrome/Application/chrome.exe", [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=2", "--window-size=1200,675",
  "--virtual-time-budget=4000", `--screenshot=${out}`, htmlPath.href,
], { stdio: "inherit" });
console.log("wrote", out);
