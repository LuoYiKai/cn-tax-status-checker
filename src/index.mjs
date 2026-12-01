#!/usr/bin/env node
/**
 * 纳税人状态批量查询 —— 无头浏览器 + 本地验证码识别
 *
 * 用法示例：
 *   node src/index.mjs --xlsx 名单.xlsx --fill
 *   node src/index.mjs --xlsx 名单.xlsx --start 0 --end 20
 *   node src/index.mjs --json companies.json --out results.json
 *
 * 说明：只查询税务机关公开的「纳税人状态查询」页面，不含任何登录态数据。
 */
import fs from "node:fs/promises";
import fsSync from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright-core";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");

const QUERY_URL = "https://etax.jiangxi.chinatax.gov.cn:8443/xxbg/view/zhsffw/#/query/nsrztcx";

const DEFAULTS = {
  channel: "msedge",
  headless: true,
  // 站点会拒绝 UA 中含 HeadlessChrome 的请求（直接断连），必须伪装成普通浏览器
  userAgent:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36 Edg/156.0.0.0",
  scoreThreshold: 6, // 验证码识别置信度（多模型投票票数）低于该值则刷码重取
  maxCaptchaDraws: 12, // 单家最多刷多少次验证码
  delayMs: 300, // 每家之间间隔，避免高频请求
  timeoutMs: 20000,
  python: "",
};

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--fill") out.fill = true;
    else if (a === "--force") out.force = true;
    else if (a === "--headed") out.headless = false;
    else if (a.startsWith("--")) {
      const key = a.slice(2);
      const val = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true;
      out[key] = val;
    } else out._.push(a);
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));

async function loadConfig() {
  let cfg = {};
  if (args.config) {
    try {
      cfg = JSON.parse(await fs.readFile(path.resolve(args.config), "utf8"));
    } catch {
      console.warn(`[warn] 读取配置失败：${args.config}`);
    }
  }
  const conf = { ...DEFAULTS, ...cfg };
  for (const k of ["channel", "userAgent", "scoreThreshold", "maxCaptchaDraws", "delayMs", "timeoutMs", "python"]) {
    if (args[k] !== undefined) conf[k] = args[k];
  }
  for (const k of ["scoreThreshold", "maxCaptchaDraws", "delayMs", "timeoutMs"]) {
    conf[k] = Number(conf[k]);
  }
  if (args.headless === false) conf.headless = false;
  conf.python = conf.python || process.env.PYTHON || "";
  return conf;
}

const conf = await loadConfig();
const log = (...a) => console.log(...a);

/**
 * 找出一个「真的能用」的 Python：候选解释器里挑第一个能 import ddddocr + openpyxl 的。
 * Windows 上 PATH 里的 python 经常是 Microsoft Store 的占位程序，直接调用会失败。
 */
function resolvePython() {
  const cands = [];
  const push = (p) => {
    if (p && !cands.includes(p)) cands.push(p);
  };
  push(conf.python);
  push("python");
  push("python3");
  const home = process.env.USERPROFILE || process.env.HOME || "";
  for (const base of [path.join(home, ".workbuddy", "binaries", "python")]) {
    for (const sub of ["versions", "envs"]) {
      let items = [];
      try {
        items = fsSync.readdirSync(path.join(base, sub));
      } catch {
        continue;
      }
      for (const it of items) {
        push(sub === "versions" ? path.join(base, sub, it, "python.exe") : path.join(base, sub, it, "Scripts", "python.exe"));
      }
    }
  }
  for (const cand of cands) {
    try {
      execFileSync(cand, ["-c", "import ddddocr, openpyxl"], { timeout: 60000, stdio: "ignore" });
      return cand;
    } catch {
      /* 下一个 */
    }
  }
  console.error(
    "[error] 找不到可用的 Python（需已安装 ddddocr 与 openpyxl）。\n" +
      "        请先执行：scripts/install.bat（Windows）或 sh scripts/install.sh\n" +
      "        或用 --python 指定解释器绝对路径。",
  );
  process.exit(1);
}

conf.python = resolvePython();

function py(script, pyArgs) {
  return JSON.parse(
    execFileSync(conf.python, [path.join(HERE, script), ...pyArgs], {
      encoding: "utf8",
      timeout: 120000,
      maxBuffer: 8 * 1024 * 1024,
    }).trim().split("\n").pop(),
  );
}

/* ---------------- 数据准备 ---------------- */

const outFile = path.resolve(args.out || "results.json");
let results = {};
try {
  results = JSON.parse(await fs.readFile(outFile, "utf8"));
} catch {
  results = {};
}

let companies;
if (args.json) {
  companies = JSON.parse(await fs.readFile(path.resolve(args.json), "utf8"));
} else if (args.xlsx) {
  const xlsx = path.resolve(args.xlsx);
  log(`[1/3] 读取名单：${xlsx}`);
  const listFile = path.join(path.dirname(outFile), "companies.json");
  py("xlsx_io.py", [
    "export",
    "--xlsx", xlsx,
    "--sheet", args.sheet || "",
    "--name-col", args["name-col"] || "A",
    "--code-col", args["code-col"] || "B",
    "--out", listFile,
  ]);
  companies = JSON.parse(await fs.readFile(listFile, "utf8"));
} else {
  console.error("缺少输入：请给 --xlsx 名单.xlsx 或 --json companies.json");
  process.exit(1);
}

const start = Number(args.start ?? 0);
const end = Math.min(Number(args.end ?? companies.length), companies.length);
log(`[2/3] 待查 ${companies.length} 家，本次处理第 ${start} ~ ${end - 1} 条`);

/* ---------------- 浏览器 ---------------- */

const browser = await chromium.launch({ channel: conf.channel, headless: conf.headless });
const ctx = await browser.newContext({
  viewport: { width: 1366, height: 800 },
  locale: "zh-CN",
  ignoreHTTPSErrors: true,
  userAgent: conf.userAgent,
});
const page = await ctx.newPage();
page.on("dialog", (d) => d.accept().catch(() => {}));

await page.goto(QUERY_URL, { waitUntil: "domcontentloaded", timeout: 60000 });
await page.waitForSelector("img.gov-captcha-code", { timeout: 30000 });
log(`      页面就绪：${await page.title()}`);

const inputs = page.locator("input");
const btnQuery = page.getByRole("button", { name: "查询", exact: true });

async function dismissDialog() {
  for (let k = 0; k < 3; k++) {
    const btn = page.locator("button:visible", { hasText: "确定" });
    if ((await btn.count()) === 0) return;
    try {
      await btn.first().click({ timeout: 2000 });
    } catch {
      return;
    }
    await page.waitForTimeout(400);
  }
}

async function refreshCaptcha() {
  await page.locator("img.gov-captcha-code").click({ timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(700);
}

async function readCaptcha(tag) {
  const src = await page.locator("img.gov-captcha-code").getAttribute("src");
  if (!src || !src.startsWith("data:")) return null;
  const p = path.join(path.dirname(outFile), `.captcha-${tag}.png`);
  await fs.writeFile(p, Buffer.from(src.split(",")[1], "base64"));
  const r = py("ocr_ensemble.py", [p]);
  await fs.rm(p, { force: true });
  return r;
}

async function queryOne(row) {
  for (let draw = 1; draw <= conf.maxCaptchaDraws; draw++) {
    await dismissDialog();
    const ocr = await readCaptcha(`${row}_${draw}`);
    if (!ocr || !ocr.best || ocr.best.length !== 4 || ocr.score < conf.scoreThreshold) {
      await refreshCaptcha();
      continue;
    }

    // 只填纳税人识别号：同时填名称会漏掉部分登记记录（跨区域报验户）
    await inputs.nth(0).fill(row.code);
    await inputs.nth(1).fill("");
    await inputs.nth(2).fill(ocr.best);

    const waitResp = page
      .waitForResponse((r) => r.url().includes("queryNsrztcxList"), { timeout: conf.timeoutMs })
      .catch(() => null);
    await btnQuery.click({ timeout: 10000 }).catch(() => {});
    const resp = await waitResp;
    let data = null;
    if (resp) {
      try {
        data = (await resp.json()).Response.Data;
      } catch {}
    }
    if (!data) continue;

    if (data.Success === true) {
      const list = Array.isArray(data.Result) ? data.Result : [];
      const st = [...new Set(list.map((x) => x.nsrztMc || ""))].filter(Boolean);
      return {
        row: row.row,
        name: row.name,
        code: row.code,
        ok: true,
        status: st.length === 1 ? st[0] : st.join("/"),
        records: list.map((x) => ({ 主管税务机关: x.swjgmc, 状态: x.nsrztMc, 名称: x.nsrmc })),
        captcha: ocr.best,
      };
    }
    const msg = data.Error ? data.Error.message : "";
    if (/验证码/.test(msg)) {
      await dismissDialog(); // 失败会自动换码，再读一张
      continue;
    }
    return { row: row.row, name: row.name, code: row.code, ok: false, error: msg };
  }
  return { row: row.row, name: row.name, code: row.code, ok: false, error: "验证码多次识别失败" };
}

/* ---------------- 主循环 ---------------- */

for (let i = start; i < end; i++) {
  const c = companies[i];
  if (!args.force && results[c.row] && results[c.row].ok) {
    continue; // 断点续跑
  }
  const r = await queryOne(c);
  results[c.row] = r;
  await fs.writeFile(outFile, JSON.stringify(results, null, 1), "utf8");
  log(`  ${r.ok ? "✓" : "×"} 第${r.row}行 ${r.name} → ${r.ok ? r.status || "(无记录)" : r.error}`);
  await page.waitForTimeout(conf.delayMs);
}

await browser.close();

/* ---------------- 回填 ---------------- */

const list = Object.values(results);
const ok = list.filter((x) => x.ok);
const stat = (s) => ok.filter((x) => x.status === s).length;
log(`[3/3] 完成：成功 ${ok.length} / ${list.length}，正常 ${stat("正常")}、注销 ${stat("注销")}、非正常 ${stat("非正常")}`);
log(`      原始结果：${outFile}`);

if (args.fill) {
  if (!args.xlsx) {
    console.error("--fill 需要配合 --xlsx 使用");
    process.exit(1);
  }
  const r = py("xlsx_io.py", [
    "fill",
    "--xlsx", path.resolve(args.xlsx),
    "--sheet", args.sheet || "",
    "--status-col", args["status-col"] || "C",
    "--results", outFile,
  ]);
  log(`      已回填 ${r.written} 行到 ${r.sheet}!${r.range}`);
}
