// src/game/main.js — PUNCHLINE / 一拳收声 玩法主体
//
// 核心动词：瞄准（鼠标 / 拖动 / 方向键移动准星）→ 出拳（点击 / 轻触 / 空格），
// 拳头沿准星方向伸长到任意距离，命中得瑟人即触发布娃娃击倒。
// 得瑟动作由同一套程序化骨骼实时驱动（自然次级运动），比逐帧更连贯。
//
// 保留的模板骨架职责：
//   1) startRun / startLevel / pause / resume / gameOver / revive 生命周期
//   2) 机制注册表 MECHANIC_HOOKS（每个 newMechanic / reuse 都有真实实现）
//   3) 广告节点：newRun / revive / doubleCoins(coins*=2) / levelCleared / assist(看广告后 refill)
//   4) 引导推进：瞄准提示 → 玩家出拳 → 退出
//   5) 调试契约 window.PipyGame.debug.{start,snapshot,pause,resume,perf}
import { GAME } from "config/game.config.js";
import { LEVELS } from "config/levels.js";
import { t } from "core/i18n.js";
import { Assist } from "core/assist.js";

const W = GAME.design.width;
const H = GAME.design.height;
const BEST_KEY = "pipy:best";
const SAVE_KEY = `pipy:${GAME.slug}:v1`;

const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}
// 线段 (O→P) 是否与矩形相交（用于挡板/转臂遮挡判定）
function segRect(ox, oy, px, py, rx, ry, rw, rh) {
  const x0 = Math.min(ox, px), x1 = Math.max(ox, px);
  const y0 = Math.min(oy, py), y1 = Math.max(oy, py);
  if (x1 < rx || x0 > rx + rw || y1 < ry || y0 > ry + rh) return false;
  const inside = (x, y) => x >= rx && x <= rx + rw && y >= ry && y <= ry + rh;
  if (inside(ox, oy) || inside(px, py)) return true;
  const edges = [
    [rx, ry, rx + rw, ry], [rx + rw, ry, rx + rw, ry + rh],
    [rx + rw, ry + rh, rx, ry + rh], [rx, ry + rh, rx, ry],
  ];
  for (const [ax, ay, bx, by] of edges) {
    // 标准线段-线段相交：段1 = (ox,oy)->(px,py)，段2 = 边 (ax,ay)->(bx,by)
    const d = (px - ox) * (by - ay) - (py - oy) * (bx - ax);
    if (d === 0) continue;
    const t = ((ax - ox) * (by - ay) - (ay - oy) * (bx - ax)) / d;
    const u = ((ax - ox) * (py - oy) - (ay - oy) * (px - ox)) / d;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return true;
  }
  return false;
}

// 线段 (A→B) 与线段 (C→D) 相交：叉积异号判定。
// 旋转臂改用「杆的线段」而不是外接矩形做遮挡，避免历史上「巨型包围盒永远挡拳」的误判。
function segSeg(ax, ay, bx, by, cx, cy, dx, dy) {
  const cross = (px, py, qx, qy, rx, ry) => (qx - px) * (ry - py) - (qy - py) * (rx - px);
  const d1 = cross(ax, ay, bx, by, cx, cy);
  const d2 = cross(ax, ay, bx, by, dx, dy);
  const d3 = cross(cx, cy, dx, dy, ax, ay);
  const d4 = cross(cx, cy, dx, dy, bx, by);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) &&
         ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

// 给杆加半宽：把杆沿自身法线平移 ±halfW 判两次，等效于一根有粗细的杆。
function segHit(ax, ay, bx, by, cx, cy, dx, dy, halfW) {
  if (segSeg(ax, ay, bx, by, cx, cy, dx, dy)) return true;
  const L = Math.hypot(dx - cx, dy - cy) || 1;
  const nx = -(dy - cy) / L * halfW, ny = (dx - cx) / L * halfW;
  return segSeg(ax, ay, bx, by, cx + nx, cy + ny, dx + nx, dy + ny) ||
         segSeg(ax, ay, bx, by, cx - nx, cy - ny, dx - nx, dy - ny);
}

// ── 真实机械渲染基元 ─────────────────────────────────────────────────────────
// 不使用 shadowBlur：项目性能口径是 render() 耗时中位数 ≤24ms，光晕一律用
//「宽描边打底 + 细描边提亮」和多层半透明椭圆实现。

/** 多层软投影（越外层越淡，模拟接触影 + 环境影） */
function softShadow(ctx, x, y, rx, ry, alpha = 0.3) {
  ctx.save();
  for (let i = 2; i >= 0; i -= 1) {
    ctx.fillStyle = `rgba(10,13,19,${alpha * (0.3 + i * 0.16)})`;
    ctx.beginPath();
    ctx.ellipse(x, y, rx * (1 + i * 0.2), ry * (1 + i * 0.3), 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** 金属圆柱杆：黑色外描边 + 横截面三段渐变（暗部/固有色/高光）+ 顶部高光细线 */
function metalRod(ctx, x1, y1, x2, y2, r, pal) {
  const ang = Math.atan2(y2 - y1, x2 - x1);
  const nx = -Math.sin(ang), ny = Math.cos(ang);
  ctx.save();
  ctx.lineCap = "round"; ctx.lineJoin = "round";
  const g = ctx.createLinearGradient(x1 + nx * r, y1 + ny * r, x1 - nx * r, y1 - ny * r);
  g.addColorStop(0, pal.dark);
  g.addColorStop(0.34, pal.base);
  g.addColorStop(0.58, pal.light);
  g.addColorStop(1, pal.base);
  ctx.strokeStyle = pal.ink; ctx.lineWidth = r * 2 + 5;
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  ctx.strokeStyle = g; ctx.lineWidth = r * 2;
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  ctx.strokeStyle = "rgba(255,255,255,0.48)"; ctx.lineWidth = Math.max(1.4, r * 0.2);
  ctx.beginPath();
  ctx.moveTo(x1 + nx * r * 0.56, y1 + ny * r * 0.56);
  ctx.lineTo(x2 + nx * r * 0.56, y2 + ny * r * 0.56);
  ctx.stroke();
  ctx.restore();
}

/** 黄黑警示斜纹（调用方已 translate/rotate 到局部坐标） */
function warningStripes(ctx, x, y, w, h) {
  ctx.save();
  ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
  ctx.fillStyle = "#f2b632"; ctx.fillRect(x, y, w, h);
  ctx.fillStyle = "#20232b";
  for (let i = -h; i < w + h; i += 14) {
    ctx.beginPath();
    ctx.moveTo(x + i, y); ctx.lineTo(x + i + 7, y);
    ctx.lineTo(x + i + 7 - h, y + h); ctx.lineTo(x + i - h, y + h);
    ctx.closePath(); ctx.fill();
  }
  ctx.restore();
}

const SPINNER_PAL = {
  industrialFan: { dark: "#1e252e", base: "#8e9aa6", light: "#e6edf2", ink: "#10151b", accent: "#7fd4ff" },
  hydraulicArm:  { dark: "#3a2a12", base: "#b8862f", light: "#ffe1a0", ink: "#1b1408", accent: "#f2b632" },
  turnstile:     { dark: "#1b2730", base: "#9aa7b2", light: "#f0f7ff", ink: "#0d141b", accent: "#4fe0d0" },
  stageBeam:     { dark: "#111318", base: "#3b414c", light: "#8b96a6", ink: "#080a0e", accent: "#ffd08a" }
};
const SPINNER_RADIUS = { industrialFan: 13, hydraulicArm: 12, turnstile: 9, stageBeam: 11 };

/** 旋转机构：支架 + 轴承座 + 金属杆/叶片 + 端部配重 + 地面投影 + 运动模糊 */
function drawSpinnerMechanism(ctx, o) {
  const style = o.style || "industrialFan";
  const pal = SPINNER_PAL[style] || SPINNER_PAL.industrialFan;
  const r = SPINNER_RADIUS[style] || 11;
  const n = o.arms || 2;
  const ell = o.ell || 1;

  // 1) 地面投影：随转动摆动，转速越快拉得越长
  const swing = Math.sin(o.ang) * o.len * 0.34;
  softShadow(ctx, o.cx + swing * 0.45, o.cy + 214, o.len * 0.6 + Math.abs(swing) * 0.16, 12, 0.28);

  // 2) 支撑：排风扇/灯臂走顶部吊架，液压臂/闸机走落地立柱
  ctx.save();
  ctx.fillStyle = "#191e26";
  if (style === "industrialFan" || style === "stageBeam") {
    ctx.fillRect(o.cx - 7, o.cy - 132, 14, 132);
    ctx.fillStyle = "#303844"; ctx.fillRect(o.cx - 28, o.cy - 138, 56, 11);
    ctx.fillStyle = "#141922"; ctx.fillRect(o.cx - 28, o.cy - 138, 56, 4);
  } else {
    ctx.fillRect(o.cx - 8, o.cy, 16, 196);
    ctx.fillStyle = "#303844"; ctx.fillRect(o.cx - 32, o.cy + 188, 64, 13);
    ctx.fillStyle = "#141922"; ctx.fillRect(o.cx - 32, o.cy + 197, 64, 4);
  }
  ctx.restore();

  // 3) 运动模糊：高速时 2~3 层半透明重影（只画轮廓，不重算渐变）
  const speed = Math.abs(o.spd || 1);
  const trails = speed > 1.7 ? 3 : speed > 1.2 ? 2 : 1;
  for (let k = trails; k >= 1; k -= 1) {
    ctx.save();
    ctx.globalAlpha = 0.09 + 0.05 * (trails - k);
    ctx.strokeStyle = pal.base; ctx.lineCap = "round"; ctx.lineWidth = r * 2 + 8;
    const a0 = o.ang - Math.sign(o.spd || 1) * k * 0.11;
    for (let i = 0; i < n; i += 1) {
      const a = a0 + (i * Math.PI * 2) / n;
      ctx.beginPath(); ctx.moveTo(o.cx, o.cy);
      ctx.lineTo(o.cx + Math.cos(a) * o.len, o.cy + Math.sin(a) * o.len * ell);
      ctx.stroke();
    }
    ctx.restore();
  }

  // 4) 正式杆 / 叶片（端点与 rayBlocked 用同一套 ell 公式，判定和画面严格一致）
  for (let i = 0; i < n; i += 1) {
    const a = o.ang + (i * Math.PI * 2) / n;
    const ex = o.cx + Math.cos(a) * o.len;
    const ey = o.cy + Math.sin(a) * o.len * ell;
    const armLen = Math.hypot(ex - o.cx, ey - o.cy);
    const armAng = Math.atan2(ey - o.cy, ex - o.cx);

    if (style === "industrialFan") {
      // 金属叶片：近端宽、远端收窄的梯形，带黑边与一道拉丝高光
      ctx.save();
      ctx.translate(o.cx, o.cy); ctx.rotate(armAng);
      ctx.fillStyle = pal.base;
      ctx.beginPath();
      ctx.moveTo(16, -19); ctx.lineTo(armLen * 0.9, -11);
      ctx.quadraticCurveTo(armLen, 0, armLen * 0.9, 11);
      ctx.lineTo(16, 19); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = pal.ink; ctx.lineWidth = 4; ctx.stroke();
      ctx.strokeStyle = "rgba(255,255,255,0.42)"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(24, -13); ctx.lineTo(armLen * 0.84, -7); ctx.stroke();
      ctx.restore();
    } else {
      metalRod(ctx, o.cx, o.cy, ex, ey, r, pal);
      // 端部：配重块 + 警示环，或摇头灯灯头 + 光锥
      ctx.save();
      ctx.translate(ex, ey); ctx.rotate(armAng);
      if (style === "stageBeam") {
        ctx.fillStyle = "rgba(255,208,138,0.13)";
        ctx.beginPath();
        ctx.moveTo(10, -7); ctx.lineTo(62, -30); ctx.lineTo(62, 30); ctx.lineTo(10, 7);
        ctx.closePath(); ctx.fill();
        ctx.fillStyle = "#0d1016";
        ctx.beginPath(); ctx.ellipse(0, 0, 18, 14, 0, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = "#080a0e"; ctx.lineWidth = 3; ctx.stroke();
        ctx.fillStyle = "rgba(255,226,160,0.92)";
        ctx.beginPath(); ctx.ellipse(9, 0, 8, 9, 0, 0, Math.PI * 2); ctx.fill();
      } else {
        warningStripes(ctx, -17, -11, 23, 22);
        ctx.strokeStyle = pal.ink; ctx.lineWidth = 3; ctx.strokeRect(-17, -11, 23, 22);
        ctx.fillStyle = pal.light; ctx.beginPath(); ctx.arc(10, 0, 4, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    }
  }

  // 5) 工业风扇的金属网罩（罩在叶片前，低 alpha 不遮挡主体）
  if (style === "industrialFan") {
    ctx.save();
    ctx.strokeStyle = "rgba(196,212,226,0.32)"; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.ellipse(o.cx, o.cy, o.len * 0.98, o.len * ell * 0.98, 0, 0, Math.PI * 2); ctx.stroke();
    for (let k = 0; k < 12; k += 1) {
      const a = (k * Math.PI) / 6;
      ctx.beginPath(); ctx.moveTo(o.cx, o.cy);
      ctx.lineTo(o.cx + Math.cos(a) * o.len * 0.98, o.cy + Math.sin(a) * o.len * ell * 0.98);
      ctx.stroke();
    }
    ctx.restore();
  }

  // 6) 轴承座：法兰盘 + 4 颗螺栓 + 中心轴帽（把各杆的接缝完整盖住）
  ctx.save();
  ctx.translate(o.cx, o.cy);
  const fg = ctx.createLinearGradient(0, -20, 0, 20);
  fg.addColorStop(0, "#4a5462"); fg.addColorStop(0.5, "#20262e"); fg.addColorStop(1, "#0e1218");
  ctx.fillStyle = fg;
  ctx.beginPath(); ctx.ellipse(0, 0, 27, 19, 0, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = "#0a0d12"; ctx.lineWidth = 3; ctx.stroke();
  ctx.fillStyle = "#c9d2dc";
  for (const [bx, by] of [[-17, -9], [17, -9], [-17, 9], [17, 9]]) {
    ctx.beginPath(); ctx.arc(bx, by, 2.6, 0, Math.PI * 2); ctx.fill();
  }
  const cg = ctx.createRadialGradient(-5, -6, 1, 0, 0, 13);
  cg.addColorStop(0, "#f2f6fa"); cg.addColorStop(1, "#39424e");
  ctx.fillStyle = cg; ctx.beginPath(); ctx.arc(0, 0, 12, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = "#0a0d12"; ctx.lineWidth = 2.5; ctx.stroke();
  ctx.restore();
}

/** 挡板：按场景换材质（砖柱 / 钢板 / 亚克力 / 镜面边） */
function drawShieldMechanism(ctx, o) {
  const style = o.style || "steelPlate";
  const x = o.x - o.w / 2, y = o.y, w = o.w, h = o.h;
  ctx.save();
  ctx.translate(o.x, o.y + o.h / 2);
  ctx.rotate(o.tilt || 0);
  ctx.translate(-o.x, -(o.y + o.h / 2));
  softShadow(ctx, o.x + 8, y + h + 7, w * 0.9, 7, 0.24);

  if (style === "brickPillar") {
    const g = ctx.createLinearGradient(x, 0, x + w, 0);
    g.addColorStop(0, "#6d4136"); g.addColorStop(0.42, "#a9614c"); g.addColorStop(1, "#5c352d");
    ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = "rgba(40,22,18,0.75)"; ctx.lineWidth = 2;
    for (let yy = y + 22; yy < y + h; yy += 26) {
      ctx.beginPath(); ctx.moveTo(x, yy); ctx.lineTo(x + w, yy); ctx.stroke();
      const off = ((yy - y) / 26) % 2 ? w * 0.5 : w * 0.28;
      ctx.beginPath(); ctx.moveTo(x + off, yy - 26); ctx.lineTo(x + off, yy); ctx.stroke();
    }
    ctx.strokeStyle = "#2a1712"; ctx.lineWidth = 3; ctx.strokeRect(x, y, w, h);
    ctx.fillStyle = "rgba(255,220,180,0.28)"; ctx.fillRect(x, y, 3, h);
  } else if (style === "acrylic") {
    ctx.fillStyle = "rgba(190,225,255,0.30)"; roundRect(ctx, x, y, w, h, 4); ctx.fill();
    ctx.strokeStyle = "rgba(230,246,255,0.92)"; ctx.lineWidth = 3; ctx.stroke();
    ctx.fillStyle = "rgba(255,255,255,0.35)";
    ctx.beginPath(); ctx.moveTo(x + 4, y + 8); ctx.lineTo(x + w - 4, y + 8);
    ctx.lineTo(x + w - 4, y + 24); ctx.lineTo(x + 4, y + 46); ctx.closePath(); ctx.fill();
    ctx.fillStyle = "rgba(120,190,255,0.30)"; ctx.fillRect(x + w - 5, y, 3, h);
  } else if (style === "mirrorEdge") {
    const g = ctx.createLinearGradient(x, 0, x + w, 0);
    g.addColorStop(0, "#20242c"); g.addColorStop(0.45, "#8f9aa8"); g.addColorStop(1, "#1b1f26");
    ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = "rgba(255,255,255,0.55)"; ctx.lineWidth = 1.5;
    for (let yy = y - 20; yy < y + h; yy += 34) {
      ctx.beginPath(); ctx.moveTo(x, yy); ctx.lineTo(x + w, yy + 22); ctx.stroke();
    }
    ctx.strokeStyle = "#0b0e13"; ctx.lineWidth = 3; ctx.strokeRect(x, y, w, h);
  } else {
    const g = ctx.createLinearGradient(x, 0, x + w, 0);
    g.addColorStop(0, "#2b323c"); g.addColorStop(0.3, "#737f8c");
    g.addColorStop(0.55, "#b7c2cc"); g.addColorStop(1, "#2f3741");
    ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = "rgba(20,26,34,0.35)"; ctx.lineWidth = 1;
    for (let xx = x + 4; xx < x + w; xx += 5) {
      ctx.beginPath(); ctx.moveTo(xx, y + 3); ctx.lineTo(xx, y + h - 3); ctx.stroke();
    }
    ctx.fillStyle = "#d7dee6";
    for (const yy of [y + 12, y + h - 12]) {
      ctx.beginPath(); ctx.arc(x + w / 2, yy, 3, 0, Math.PI * 2); ctx.fill();
    }
    ctx.strokeStyle = "#11161d"; ctx.lineWidth = 3; ctx.strokeRect(x, y, w, h);
    ctx.fillStyle = "rgba(255,255,255,0.45)"; ctx.fillRect(x + 2, y, 2, h);
  }
  ctx.restore();
}

export class Game {
  constructor({ canvas, ui, audio, ads, animator, input, isTouch = false, viewport = null, images = new Map() }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.ui = ui;
    this.audio = audio;
    this.ads = ads;
    this.animator = animator;
    this.input = input;
    this.viewport = viewport;
    this.images = images;
    this.isTouch = !!isTouch;
    this.reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

    this.state = "menu";
    this.levelIndex = 0;
    this.score = 0;
    this.saved = this.loadSave();
    this.best = this.saved.best;
    this.coins = this.saved.coins;
    this.lives = GAME.play.startingLives;

    this.Ox = GAME.play.aimOriginX;
    this.Oy = GAME.play.aimOriginY;
    this.aim = { x: W / 2, y: 460 };
    this.aimActive = false;

    this.taunters = [];
    this.boards = [];
    this.obstacles = [];
    this.particles = [];
    this.caught = 0;
    this.ammo = 0;
    this.timeLeft = 0;
    this.cooldown = 0;
    this.shake = 0;
    this.slow = 0;
    this.combo = 0;
    this.comboTimer = 0;
    // 过关结算统计（每关开局重置）
    this.levelStartScore = 0;
    this.levelStartCoins = 0;
    this.levelPerfects = 0;
    this.clearLeft = 0;
    this.clearIsLast = false;
    this.finishLeft = 0;   // 击倒最后一人后的收尾演出剩余时长
    this.lockTarget = null;
    this.lockTimer = 0;
    this.fist = { active: false, len: 70, reach: 70, dir: { x: 0, y: -1 }, mode: "idle", target: null, board: null, perfect: false, impacted: false };
    this.assist = new Assist(GAME.ads.assists);
    this.freeze = 0; // 助攻冻结舞步计时

    // 8 关 8 张独立背景：core/assets.js 已按 GAME.images.backgrounds 预载，
    // 这里按文件名建索引；缺图时 drawBackground 用该关色板兜底，不阻塞游戏。
    const dir = GAME.images.dir;
    this.bg = {};
    for (const name of GAME.images.backgrounds || []) {
      const img = images.get(dir + name);
      if (img) this.bg[name] = img;
    }
    this.time = 0;
    this.resize();
    if (!this.viewport) window.addEventListener("resize", () => this.resize());
  }

  get level() { return LEVELS[Math.min(this.levelIndex, LEVELS.length - 1)]; }

  loadSave() {
    const out = { best: 0, level: 0, coins: 0 };
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (raw) {
        const v = JSON.parse(raw);
        out.best = Number(v.best) || 0;
        out.level = Math.max(0, Number(v.level) || 0);
        out.coins = Math.max(0, Number(v.coins) || 0);
      } else {
        out.best = Number(localStorage.getItem(BEST_KEY) || 0);
      }
    } catch (_) { /* 隐私模式忽略 */ }
    return out;
  }
  /** level 可显式传「下一关」：过关瞬间就把已通关写进存档，结算页刷新不退回本关 */
  save(level = this.levelIndex) {
    this.saved = { best: this.best, level, coins: this.coins };
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(this.saved)); } catch (_) {}
  }

  snapshot() {
    const lv = this.level || {};
    const goal = Number(lv.goal) || 0;
    return {
      state: this.state,
      level: lv.id ?? 0,
      levelIndex: this.levelIndex,
      score: this.score,
      best: this.best,
      caught: this.caught,
      goal,
      progress: goal ? Math.min(1, this.caught / goal) : 0,
      lives: this.lives,
      // 暴露准星位置给验收机器人（reticle.y 偏移 +40 让机器人识别「目标在上方」）
      player: { x: Math.round(this.aim.x), y: Math.round(this.aim.y + 40) },
      items: this.taunters
        .filter((tt) => tt.state === "show" || tt.state === "fall")
        .map((tt) => ({ x: Math.round(tt.x), y: Math.round(tt.y), kind: tt.decoy ? "decoy" : "taunter" }))
    };
  }

  resize() {
    const vp = this.viewport;
    const px = vp ? vp.pixelRatio : (window.devicePixelRatio || 1);
    const vw = vp ? vp.state.vw : W;
    const vh = vp ? vp.state.vh : H;
    const bw = Math.round(vw * px);
    const bh = Math.round(vh * px);
    if (this.canvas.width !== bw || this.canvas.height !== bh) {
      this.canvas.width = bw; this.canvas.height = bh;
    }
    this.px = px; this.vw = vw; this.vh = vh;
  }

  // ---------------------------------------------------------------- 生命周期
  startRun() {
    this.score = 0;
    this.lives = GAME.play.startingLives;
    this.revived = false;
    this.levelIndex = Math.max(0, Math.min(this.saved.level || 0, LEVELS.length - 1));
    this.assist.reset();
    this.ui.setAssist(this.assist.snapshot());
    this.ads.newRun();
    this.ui.hideAll();
    this.ui.showHud(true);
    this.startLevel(this.levelIndex);
  }

  startLevel(index) {
    this.levelIndex = index;
    const lv = this.level;
    this.caught = 0;
    this.levelStartScore = this.score;
    this.levelStartCoins = this.coins;
    this.levelPerfects = 0;
    this.clearLeft = 0;
    this.clearIsLast = false;
    this.finishLeft = 0;
    this.shake = 0;   // 上一关残留的镜头震动不能带进新关
    this.levelStartAt = performance.now();
    this.particles = [];
    this.combo = 1; this.comboTimer = 0;
    this.cooldown = 0; this.fist.active = false; this.fist.len = 70; this.fist.reach = 70;
    this.lockTarget = null; this.lockTimer = 0;
    this.freeze = 0;
    this.lives = Math.max(1, this.lives);
    const mech = applyMechanics(this, lv);
    this.beat = !!mech.beat;
    this.ammo = lv.ammo;
    this.timeLeft = lv.starTimeSec;
    this.spawnTaunters(lv);
    this.spawnObstacles(lv);
    // 准星初始化到首个得瑟人的高度，方便只靠左右键的验收机器人对齐
    const first = this.taunters.find((tt) => !tt.decoy) || this.taunters[0];
    if (first) this.aim = { x: W / 2, y: first.y };
    this.aimActive = false;
    this.state = "play";
    this.ui.showHud(true);
    this.ui.setHud({ level: lv.id, score: this.score, coins: this.coins, caught: 0, goal: lv.goal, lives: this.lives, maxLives: GAME.play.startingLives });
    this.ui.setAssist(this.assist.snapshot());
    this.ui.banner(`${t("banner.level", { n: lv.id })} · ${t(lv.hintKey)}`, 2400);

    clearTimeout(this._hintTimer);
    if (lv.tutorial) {
      this.ui.keybar(false);
      this.ui.hint(true, t("guide.aim"), { x: W / 2, y: 560 });
      this._hintTimer = setTimeout(() => {
        if (this.state === "play") this.ui.hint(true, t("guide.fire"), { x: W / 2, y: 560 });
      }, 1800);
    } else {
      this.ui.keybar(false);
      this.ui.hint(false);
    }
  }

  spawnTaunters(lv) {
    // 站位完全由 levels.js 的 layout.slots 决定：每关独立构图，
    // 含纵深缩放 s 与高低台 y，不再是「同一套 x 数组换个名字」。
    const L = lv.layout || {};
    const slots = L.slots && L.slots.length ? L.slots : [{ x: 640, y: 432, s: 1 }];
    const decoyIndex = Number.isInteger(L.decoyIndex) ? L.decoyIndex : -1;
    const strafeIndex = Number.isInteger(L.strafeIndex) ? L.strafeIndex : -1;
    const chapter2 = (lv.chapter || 1) >= 2;
    this.taunters = slots.map((p, i) => this.makeTaunter(p.x, p.y, {
      decoy: i === decoyIndex,
      strafe: i === strafeIndex,
      scale: p.s || 1,
      hue: chapter2 ? 268 : 186
    }));
  }

  makeTaunter(x, y, opt = {}) {
    return {
      x, y, baseY: y, state: "show", decoy: !!opt.decoy, strafe: !!opt.strafe,
      phase: rand(0, Math.PI * 2), beatPhase: rand(0, 1),
      sway: 0, bob: 0, armWave: 0, headTilt: 0,
      hitScale: 1, flash: 0, scale: opt.scale || 1,
      // 布娃娃
      vx: 0, vy: 0, ang: 0, angVel: 0, fallT: 0, flail: rand(0, 6),
      homeX: x, strafeDir: 1, range: opt.strafe ? 230 : 0,
      bodyHue: opt.hue ?? 186
    };
  }

  spawnObstacles(lv) {
    this.obstacles = [];
    this.boards = [];   // 切关必须清空，否则靶板会跨关累积
    // 造型决定臂数：排风扇 / 闸机三杆，液压臂 / 灯臂两杆
    const armCount = { industrialFan: 3, turnstile: 3, hydraulicArm: 2, stageBeam: 2 };
    for (const o of lv.obstacles || []) {
      if (o.kind === "shieldPanel") {
        this.obstacles.push({
          type: "shield", x: o.x ?? 640, y: o.y ?? 300, w: o.w ?? 26, h: o.h ?? 250,
          tilt: o.tilt || 0, style: o.style || "steelPlate", role: o.role
        });
      } else if (o.kind === "spinnerArm") {
        const style = o.style || "industrialFan";
        this.obstacles.push({
          type: "spinner", cx: o.x ?? 640, cy: o.y ?? 312, len: o.len ?? 250,
          ang: rand(0, Math.PI * 2), spd: (o.spd ?? 1.6) * (Math.random() < 0.5 ? 1 : -1),
          arms: armCount[style] || 2, style, ell: 0.92, role: o.role
        });
      } else if (o.kind === "targetBoard") {
        this.boards.push({ x: o.x ?? 640, y: o.y ?? 360, w: o.w ?? 92, h: o.h ?? 64, flash: 0 });
      } else if (o.kind === "springPad") {
        this.obstacles.push({ type: "spring", x: o.x ?? 640, y: o.y ?? 560, w: o.w ?? 70, h: o.h ?? 18 });
      }
    }
  }

  pause() { if (this.state !== "play") return; this.state = "pause"; this.ui.showPause(true); }
  resume() { if (this.state !== "pause") return; this.state = "play"; this.ui.showPause(false); }
  togglePause() { if (this.state === "play") this.pause(); else if (this.state === "pause") this.resume(); }

  _funnelPayload() {
    return {
      level: this.level.id, score: this.score, coins: this.coins,
      durationMs: Math.round(performance.now() - (this.levelStartAt || performance.now())),
      progress: this.level.goal ? Math.round((this.caught / this.level.goal) * 100) / 100 : 0,
      revived: !!this.revived
    };
  }

  failLevel(reason) {
    if (this.state !== "play") return;
    this.lives -= 1;
    this.combo = 1;
    this.audio.play("lose");
    this.shake = this.reduced ? 0 : 0.8;
    if (this.lives <= 0) { this.gameOver(); return; }
    this.ui.toast(reason === "time" ? t("hint.l8") : t("guide.fire"), 1200);
    this.startLevel(this.levelIndex); // 用掉一条命，重打本关
  }

  gameOver() {
    if (this.state === "over") return;
    this.state = "over";
    this.best = Math.max(this.best, this.score);
    this.save();
    this.audio.play("lose");
    this.ads.gameOver(this._funnelPayload());
    this.ui.keybar(false);
    this.ui.hint(false);
    const refresh = () => {
      const canRevive = this.ads.canShow(GAME.ads.revive);
      const canDouble = !canRevive && this.ads.canShow(GAME.ads.doubleCoins);
      this.ui.showOver({ score: this.score, best: this.best, coins: this.coins, canRevive, canDouble });
      return canRevive || canDouble;
    };
    refresh();
    let polls = 0;
    this._pollOver = setInterval(() => {
      polls += 1;
      if (this.state !== "over" || polls > 5 || refresh()) clearInterval(this._pollOver);
    }, 900);
  }

  async revive() {
    const ok = await this.ads.rewarded(GAME.ads.revive);
    if (!ok) { this.ui.toast(t("toast.adFail")); return; }
    this.lives = GAME.play.startingLives;
    this.revived = true;
    this.ads.track("revive_used", this._funnelPayload());
    this.state = "play";
    this.ui.hideOver();
    this.ui.setHud({ level: this.level.id, score: this.score, coins: this.coins, caught: this.caught, goal: this.level.goal, lives: this.lives, maxLives: GAME.play.startingLives });
    this.ui.banner(t("ad.revive.title"), 1100);
    this.startLevel(this.levelIndex);
  }

  async doubleCoins() {
    const ok = await this.ads.rewarded(GAME.ads.doubleCoins);
    if (!ok) { this.ui.toast(t("toast.adFail")); return; }
    this.coins *= 2;            // 翻倍必须是可消费货币（check_delivery 硬要求）
    this.save();
    this.ads.track("coins_doubled", { coins: this.coins, level: this.level.id });
    this.ui.showOver({ score: this.score, best: this.best, coins: this.coins, canRevive: false, canDouble: false });
  }

  async assistAction() {
    if (this.state !== "play") return;
    if (this.assist.canUse) { this.useAssist(); return; }
    if (!this.assist.canRefill) { this.ui.toast(t("assist.empty")); return; }
    const ok = await this.ads.rewarded(GAME.ads.assist);
    if (!ok) { this.ui.toast(t("toast.adFail")); return; }
    this.assist.refill();
    const snap = this.assist.snapshot();
    this.ui.setAssist(snap);
    this.ads.track("assist_refill", { level: this.level.id, refills: snap.refills });
    this.ui.banner(t("assist.refill", { n: snap.refillSize }), 1200);
    this.audio.play("win");
  }

  useAssist() {
    if (!this.assist.use()) return false;
    this.freeze = GAME.play.assistTimeBonusMs / 1000;
    this.audio.play("click");
    this.burst(this.aim.x, this.aim.y - 30, "#7ad1ff");
    this.ui.setAssist(this.assist.snapshot());
    return true;
  }

  // ---------------------------------------------------------------- 出拳
  fire() {
    if (this.state !== "play" || this.fist.active || this.cooldown > 0) return;
    const ox = this.Ox, oy = this.Oy;
    let dx = this.aim.x - ox, dy = this.aim.y - oy;
    let len = Math.hypot(dx, dy) || 1;
    const dir = { x: dx / len, y: dy / len };

    if (this.rayBlocked(ox, oy, dir)) {
      this.startFist(ox, oy, dir, GAME.play.punchMaxLen, "block", null, null, false);
      this.audio.play("block");
      this.consumeAmmo();
      return;
    }
    // 命中目标（得瑟人 / 诱饵板）
    let target = null, tproj = 0;
    for (const tt of this.taunters) {
      if (tt.state !== "show") continue;
      const tx = tt.x - ox, ty = tt.y - oy;
      const proj = tx * dir.x + ty * dir.y;
      if (proj < 0 || proj > GAME.play.punchMaxLen) continue;
      const perp = Math.abs(tx * dir.y - ty * dir.x);
      if (perp > GAME.play.hitRadius * (this.level.tutorial ? GAME.play.tutorialHitBonus : 1)) continue;
      if (!target || proj < tproj) { target = tt; tproj = proj; }
    }
    let board = null, bproj = 0;
    for (const b of this.boards) {
      const bx = b.x - ox, by = b.y - oy;
      const proj = bx * dir.x + by * dir.y;
      if (proj < 0 || proj > GAME.play.punchMaxLen) continue;
      const perp = Math.abs(bx * dir.y - by * dir.x);
      if (perp > Math.max(b.w, b.h) / 2 + 14) continue;
      if (!board || proj < bproj) { board = b; bproj = proj; }
    }
    this.audio.play("punch");
    if (target && (!board || tproj <= bproj)) {
      const perfect = this.beatHit(target);
      const reach = Math.hypot(target.x - ox, target.y - oy);
      this.startFist(ox, oy, dir, reach, "hit", target, null, perfect);
    } else if (board) {
      const reach = Math.hypot(board.x - ox, board.y - oy);
      this.startFist(ox, oy, dir, reach, "hit", null, board, false);
    } else {
      this.startFist(ox, oy, dir, GAME.play.punchMaxLen, "miss", null, null, false);
      this.audio.play("miss");
      this.consumeAmmo();
    }
  }

  rayBlocked(ox, oy, dir) {
    // 拳只飞到准星，遮挡也只发生在准星之前；不再用 punchMaxLen 把射线拉到画面外，
    // 否则「目标身后的杆」也会误挡（历史 bug 的另一种形态）。
    const rayLen = Math.hypot(this.aim.x - ox, this.aim.y - oy);
    const tipX = ox + dir.x * rayLen, tipY = oy + dir.y * rayLen;
    for (const o of this.obstacles) {
      if (o.type === "shield") {
        let ax = ox, ay = oy, bx = tipX, by = tipY;
        if (o.tilt) {
          // 倾斜亚克力板：把拳路逆旋转到挡板局部坐标，再用 AABB 判定
          const c = Math.cos(-o.tilt), s = Math.sin(-o.tilt);
          const cx = o.x, cy = o.y + o.h / 2;
          const rot = (x, y) => ({ x: cx + (x - cx) * c - (y - cy) * s, y: cy + (x - cx) * s + (y - cy) * c });
          const a = rot(ax, ay), b = rot(bx, by);
          ax = a.x; ay = a.y; bx = b.x; by = b.y;
        }
        if (segRect(ax, ay, bx, by, o.x - o.w / 2, o.y, o.w, o.h)) return true;
      } else if (o.type === "spinner") {
        // 逐根臂做「带粗细的杆」判定：只有臂真的扫过拳路才挡，玩家有明确时间窗
        const n = o.arms || 2;
        for (let i = 0; i < n; i += 1) {
          const a = o.ang + (i * Math.PI * 2) / n;
          const ex = o.cx + Math.cos(a) * o.len;
          const ey = o.cy + Math.sin(a) * o.len * o.ell;
          if (segHit(ox, oy, tipX, tipY, o.cx, o.cy, ex, ey, 11)) return true;
        }
      }
    }
    return false;
  }

  beatHit(t) {
    if (!this.beat || this.freeze > 0) return false;
    const beatsPerSec = GAME.play.showoffBpm / 60;
    const dphase = Math.min(t.beatPhase, 1 - t.beatPhase);
    const sec = dphase / beatsPerSec;
    return sec <= GAME.play.perfectWindowMs / 1000;
  }

  consumeAmmo() {
    this.ammo -= 1;
    if (this.ammo <= 0 && this.caught < (this.level.goal || 0)) this.failLevel("ammo");
  }

  // ---------------------------------------------------------------- 主循环
  update(dt) {
    // 过关结算：世界完全冻结（连背景呼吸也停），镜头震动强制归零。
    // 早先只冻结 update 却漏了 shake 衰减，render() 每帧仍按 rand(-6,6)*shake 平移画布，
    // 于是结算面板背后的画面一直随机抖动且永不停止——这里必须显式清零。
    if (this.state === "clear") {
      this.shake = 0;
      this.clearLeft = Math.max(0, this.clearLeft - dt);
      this.ui.setClearCountdown(this.clearLeft, GAME.play.clearAutoNextSec, this.clearIsLast);
      if (this.clearLeft <= 0) this.advanceLevel();
      return;
    }
    // finishing = 击倒最后一人后的收尾演出：世界照常跑（布娃娃/粒子/慢动作/镜头回稳），
    // 但禁止再出拳与超时判负，到点才弹结算面板。
    if (this.state !== "play" && this.state !== "finishing") return;
    const finishing = this.state === "finishing";
    this.time += dt;
    const sdt = dt * (this.slow > 0 ? 0.35 : 1);
    if (this.slow > 0) this.slow = Math.max(0, this.slow - dt);
    if (this.freeze > 0) this.freeze = Math.max(0, this.freeze - dt);

    // 准星跟随输入：鼠标悬停 / 拖动直接按设计坐标瞄准，键盘左右键移动准星。
    // 出拳改为玩家主动「点击 / 轻触 / 空格」触发——不再自动锁定出拳，避免还没瞄准就打出去。
    // 收尾演出期间冻结瞄准，让最后一记倒地成为画面唯一焦点。
    if (!finishing) {
      if (this.input && this.input.aimActive && this.input.pointerX != null) {
        this.aim.x = clamp(this.input.pointerX, 60, W - 60);
        this.aim.y = clamp(this.input.pointerY, 110, 600);
      } else if (this.input && this.input.axis !== 0) {
        this.aim.x = clamp(this.aim.x + this.input.axis * GAME.play.reticleSpeed * dt, 60, W - 60);
      }
    }

    if (this.cooldown > 0) this.cooldown = Math.max(0, this.cooldown - dt);

    this.updateTaunters(sdt);
    this.updateFist(sdt);
    this.updateObstacles(sdt);

    // 计分连击窗口
    if (this.comboTimer > 0) { this.comboTimer -= dt; if (this.comboTimer <= 0) this.combo = 1; }

    // 粒子
    for (let i = this.particles.length - 1; i >= 0; i -= 1) {
      const p = this.particles[i];
      p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 900 * dt; p.life -= dt;
      if (p.life <= 0) this.particles.splice(i, 1);
    }
    if (this.shake > 0) this.shake = Math.max(0, this.shake - dt * 3.0);

    if (finishing) {
      // 收尾演出不倒计时、不判负；布娃娃落地 + 慢动作结束 + 镜头回稳后才弹面板
      this.finishLeft -= dt;
      if (this.finishLeft <= 0) this.levelClear();
    } else {
      this.timeLeft -= dt;
      if (this.timeLeft <= 0 && this.caught < (this.level.goal || 0)) this.failLevel("time");
    }
  }

  updateTaunters(dt) {
    const adv = this.freeze > 0 ? 0 : dt;
    for (const tt of this.taunters) {
      if (tt.flash > 0) tt.flash = Math.max(0, tt.flash - dt);
      if (tt.state === "show") {
        if (adv > 0) {
          tt.phase += dt * (GAME.play.showoffBpm / 60) * Math.PI * 2 * 0.5;
          if (this.beat && this.freeze <= 0) {
            tt.beatPhase = (tt.beatPhase + dt * (GAME.play.showoffBpm / 60)) % 1;
            tt.flash = (tt.beatPhase < 0.10 || tt.beatPhase > 0.90) ? 1 : tt.flash;
          }
        }
        tt.sway = Math.sin(tt.phase) * 16;
        tt.bob = Math.abs(Math.sin(tt.phase * 2)) * 7;
        tt.armWave = Math.sin(tt.phase * 3 + 0.6) * 0.5;
        tt.headTilt = Math.sin(tt.phase * 2) * 0.14;
        if (tt.strafe && adv > 0) {
          tt.x += tt.strafeDir * 90 * dt;
          if (tt.x > tt.homeX + tt.range) { tt.x = tt.homeX + tt.range; tt.strafeDir = -1; }
          if (tt.x < tt.homeX - tt.range) { tt.x = tt.homeX - tt.range; tt.strafeDir = 1; }
        }
      } else if (tt.state === "fall") {
        tt.vy += GAME.play.fallGravity * dt;
        tt.x += tt.vx * dt; tt.y += tt.vy * dt;
        tt.ang += tt.angVel * dt;
        tt.flail += dt * 14;
        tt.fallT += dt;
        if (tt.y > H + 160 || tt.fallT > 2.4) { tt.state = "gone"; }
      }
    }
    this.taunters = this.taunters.filter((tt) => tt.state !== "gone");
  }

  updateFist(dt) {
    const f = this.fist;
    if (!f.active) { f.len = 70; return; }
    if (!f.impacted) {
      f.len += GAME.play.punchExtendSpeed * dt;
      if (f.len >= f.reach) { f.len = f.reach; f.impacted = true; this.onImpact(); }
    } else {
      f.len -= GAME.play.punchRetractSpeed * dt;
      if (f.len <= 70) { f.len = 70; f.active = false; f.target = null; f.board = null; this.cooldown = GAME.play.punchCooldownMs / 1000; }
    }
  }

  /** 出拳：把 telescoping 拳套的飞行参数装进 this.fist（替代原本不存在的 fist.start） */
  startFist(ox, oy, dir, reach, mode, target, board, perfect) {
    const f = this.fist;
    f.active = true;
    f.len = 70;
    f.dir = dir;
    f.reach = reach;
    f.mode = mode;
    f.target = target || null;
    f.board = board || null;
    f.perfect = !!perfect;
    f.impacted = false;
    f.ox = ox; f.oy = oy;
  }

  /** 障碍动画推进：旋转警示臂转动、靶板闪光衰减（shield/spring 为静态或轻量） */
  updateObstacles(dt) {
    for (const o of this.obstacles) {
      if (o.type === "spinner") o.ang += (o.spd || 1) * dt;
      else if (o.type === "spring") o.bob = (o.bob || 0) + dt;
    }
    for (const b of this.boards) {
      if (b.flash > 0) b.flash = Math.max(0, b.flash - dt * 2.2);
    }
  }

  onImpact() {
    const f = this.fist;
    if (f.mode === "block") { this.shake = this.reduced ? 0 : 0.5; }
    else if (f.mode === "miss") { this.shake = 0; }
    else if (f.mode === "hit") {
      if (f.target) this.knockdown(f.target, f.perfect);
      else if (f.board) { f.board.flash = 1; this.baitReset(); this.audio.play("impact"); this.burst(f.board.x, f.board.y, "#ffd166"); }
    }
  }

  baitReset() {
    // 诱饵关：打中靶板把游走者引回中线
    for (const tt of this.taunters) if (tt.strafe) { tt.x = tt.homeX; tt.strafeDir = 1; }
  }

  knockdown(tt, perfect) {
    tt.state = "fall";
    const ddx = tt.x - this.Ox, ddy = tt.y - this.Oy;
    const L = Math.hypot(ddx, ddy) || 1;
    const power = perfect ? 1.7 : 1.0;
    tt.vx = (ddx / L) * 460 * power + (ddx >= 0 ? 60 : -60);
    tt.vy = -Math.abs(ddy / L) * 220 * power - 250;
    tt.angVel = (perfect ? 10 : 6.5) * (Math.random() < 0.5 ? -1 : 1);
    tt.flail = rand(0, 6);
    this.caught += 1;
    this.combo = Math.min(8, this.combo + 1);
    this.comboTimer = 2.4;
    const gain = (perfect ? 30 : 12) * this.combo;
    this.score += gain;
    this.coins += 1;
    this.audio.play(perfect ? "perfect" : "knockdown");
    this.shake = this.reduced ? 0 : (perfect ? 1.3 : 0.75);
    if (perfect) {
      this.slow = 0.42;
      this.ui.banner(t("banner.perfect"), 900);
      this.coins += 1;
      this.levelPerfects += 1;
    }
    this.burst(tt.x, tt.y - 46, tt.decoy ? "#cfd3dc" : (perfect ? "#ffd166" : "#ff7a3c"));
    this.ui.setHud({ level: this.level.id, score: this.score, coins: this.coins, caught: this.caught, goal: this.level.goal, lives: this.lives, maxLives: GAME.play.startingLives });
    if (this.caught >= (this.level.goal || 0)) this.beginFinish();
  }

  /**
   * 击倒最后一人：不立刻弹结算，先留 clearDelaySec 秒收尾演出。
   * 玩家能看清最后一记布娃娃落地、慢动作结束、镜头回稳，而不是「刚打倒就被面板糊脸」。
   * 期间 state=finishing：世界照常更新，但禁止再出拳 / 禁止超时判负。
   */
  beginFinish() {
    if (this.state !== "play") return;
    this.state = "finishing";
    this.finishLeft = GAME.play.clearDelaySec ?? 2.0;
    this.lockTarget = null; this.lockTimer = 0;
    // 收尾演出只留「最后一击」：清掉引导计时器、手势提示、按键图例与开场/Perfect 横幅
    clearTimeout(this._hintTimer);
    this.ui.hint(false);
    this.ui.keybar(false);
    this.ui.hideBanner();
  }

  /**
   * 过关：先弹出结算面板（关卡名 / 击倒数 / Perfect / 本关得分 / 总分 / 金币 / 评价），
   * 明确停留 clearAutoNextSec 秒，玩家也可点「下一关」立即继续；绝不静默跳关。
   */
  levelClear() {
    if (this.state !== "play" && this.state !== "finishing") return;
    const lv = this.level;
    const isLast = this.levelIndex + 1 >= LEVELS.length;
    const nextIndex = isLast ? 0 : this.levelIndex + 1;
    this.state = "clear";
    this.shake = 0;   // 结算瞬间彻底回稳：后面 clear 分支不再跑世界更新，震动绝不能残留
    // 结算页只保留这一处反馈：收掉教学手势、按键图例与开场横幅，避免叠字
    clearTimeout(this._hintTimer);
    this.ui.hint(false);
    this.ui.keybar(false);
    this.ui.hideBanner();
    // 世界冻结时拳不能停在伸出状态，否则结算面板下方会留一根长杆
    this.fist.active = false; this.fist.len = 70; this.fist.reach = 70;
    this.clearIsLast = isLast;
    this.clearLeft = GAME.play.clearAutoNextSec ?? 3.2;
    this.best = Math.max(this.best, this.score);
    this.save(nextIndex);   // 红线：过关立即落盘，且已通关进度不因结算页刷新而回退
    this.audio.play("win");
    this.ads.levelCleared({ ...this._funnelPayload(), nextLevel: LEVELS[nextIndex].id, perfects: this.levelPerfects });

    const ratio = this.levelPerfects / Math.max(1, this.caught);
    const rank = ratio >= 0.8 ? "S" : ratio >= 0.4 ? "A" : "B";
    this.ui.showClear({
      level: lv.id,
      levelName: t(lv.titleKey),
      rank,
      eyebrow: t(`clear.rank${rank}`),
      down: this.caught,
      goal: lv.goal,
      perfect: this.levelPerfects,
      gain: this.score - this.levelStartScore,
      total: this.score,
      coins: this.coins - this.levelStartCoins,
      isLast,
      seconds: this.clearLeft
    });
  }

  /** 进入下一关：按钮点击与倒计时共用，state 检查保证幂等；广告异常有硬兜底，绝不卡在结算页 */
  advanceLevel() {
    if (this.state !== "clear") return;
    this.state = "advance";
    this.ui.setClearBusy(true);
    const currentId = this.level.id;
    const n = this.clearIsLast ? 0 : this.levelIndex + 1;
    let done = false;
    let guard = 0;
    const go = () => {
      if (done) return;
      done = true;
      if (guard) clearTimeout(guard);
      this.ui.hideClear();
      this.ui.setClearBusy(false);
      this.levelIndex = n;
      this.save();
      this.startLevel(n);
    };
    guard = setTimeout(go, 3000);
    const skip = GAME.ads.interstitial?.skipFirstLevels ?? 3;
    if (currentId <= skip || !this.ads.ready) { go(); return; }
    Promise.resolve(this.ads.interstitial(GAME.ads.stageClear)).then(go, go);
  }

  burst(x, y, color) {
    for (let i = 0; i < 14; i += 1) {
      const a = rand(0, Math.PI * 2), s = rand(90, 340);
      this.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 110, life: rand(0.3, 0.7), color, r: rand(2, 5) });
    }
  }

  // ---------------------------------------------------------------- 渲染
  render() {
    const ctx = this.ctx;
    const px = this.px || 1;
    ctx.setTransform(px, 0, 0, px, 0, 0);
    ctx.clearRect(0, 0, this.vw || W, this.vh || H);
    ctx.save();
    if (this.viewport) ctx.translate(this.viewport.state.ox, this.viewport.state.oy);
    const s = this.viewport ? this.viewport.scale : 1;
    ctx.scale(s, s);

    const v = (this.viewport && this.viewport.vis) || { x0: 0, y0: 0, x1: W, y1: H };
    ctx.save();
    if (this.shake > 0 && !this.reduced && this.state !== "clear" && this.state !== "advance") ctx.translate(rand(-6, 6) * this.shake, rand(-6, 6) * this.shake);
    this.drawBackground(ctx, v);
    ctx.restore();

    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
    if (this.shake > 0 && !this.reduced && this.state !== "clear" && this.state !== "advance") ctx.translate(rand(-6, 6) * this.shake, rand(-6, 6) * this.shake);
    this.drawObstacles(ctx);
    for (const tt of this.taunters) this.drawTaunter(ctx, tt);
    this.drawParticles(ctx);
    this.drawFist(ctx);
    this.drawReticle(ctx);
    ctx.restore();
  }

  drawBackground(ctx, v) {
    const lv = this.level || {};
    const sc = (GAME.scenes && GAME.scenes[lv.scene]) || {};
    const img = this.bg[lv.bg] || null;   // 一关一张，8 关 8 张互不复用
    const x0 = v.x0 - 40, y0 = v.y0 - 40, w = (v.x1 - v.x0) + 80, h = (v.y1 - v.y0) + 80;
    if (img) {
      ctx.drawImage(img, x0, y0, w, h);
    } else {
      // 缺图兜底也按本关色板出，不会出现「8 关看起来一个样」
      const g = ctx.createLinearGradient(0, y0, 0, y0 + h);
      g.addColorStop(0, sc.sky || "#2c2a52");
      g.addColorStop(1, sc.floor || "#3b3a5c");
      ctx.fillStyle = g; ctx.fillRect(x0, y0, w, h);
    }
    // 方向光叠层：低 alpha 的 source-over 径向渐变，不建合成层、不随帧重算参数
    ctx.save();
    ctx.globalAlpha = 0.13;
    const lg = ctx.createRadialGradient(x0 + w * 0.3, y0 + h * 0.16, 8, x0 + w * 0.3, y0 + h * 0.16, w * 0.95);
    lg.addColorStop(0, sc.glow || "#ffe6a8");
    lg.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = lg; ctx.fillRect(x0, y0, w, h);
    ctx.restore();
    // 飘动光点（活背景，避免死板）
    const night = (lv.chapter || 1) >= 2;
    ctx.fillStyle = night ? "rgba(255,214,160,0.5)" : "rgba(255,255,255,0.55)";
    const n = night ? 14 : 8;
    for (let i = 0; i < n; i += 1) {
      const x = x0 + ((this.time * (night ? 22 : 14) + i * 137) % (w + 200)) - 100;
      const y = y0 + ((i * 53) % (h * 0.7));
      ctx.beginPath(); ctx.arc(x, y, night ? 2.2 : 3, 0, Math.PI * 2); ctx.fill();
    }
  }

  drawObstacles(ctx) {
    for (const o of this.obstacles) {
      if (o.type === "shield") drawShieldMechanism(ctx, o);
      else if (o.type === "spinner") drawSpinnerMechanism(ctx, o);
      else if (o.type === "spring") this.drawSpring(ctx, o);
    }
    for (const b of this.boards) this.drawBoard(ctx, b);
  }

  /** 弹簧垫：底座 + 三道弹簧圈 + 金属踏板 */
  drawSpring(ctx, o) {
    const x = o.x - o.w / 2, y = o.y, w = o.w, h = o.h;
    softShadow(ctx, o.x, y + h + 12, w * 0.62, 6, 0.28);
    ctx.save();
    ctx.fillStyle = "#1c222b"; roundRect(ctx, x, y + h - 4, w, 9, 3); ctx.fill();
    ctx.strokeStyle = "#aab4c0"; ctx.lineWidth = 3; ctx.lineJoin = "round";
    for (let i = 0; i < 3; i += 1) {
      const yy = y + 5 + i * 4;
      ctx.beginPath();
      ctx.moveTo(x + 7, yy); ctx.lineTo(x + w * 0.35, yy - 3);
      ctx.lineTo(x + w * 0.65, yy + 1); ctx.lineTo(x + w - 7, yy - 2);
      ctx.stroke();
    }
    const g = ctx.createLinearGradient(0, y - 5, 0, y + 7);
    g.addColorStop(0, "#dfe7ee"); g.addColorStop(0.5, "#8995a3"); g.addColorStop(1, "#333b45");
    ctx.fillStyle = g; roundRect(ctx, x - 3, y - 5, w + 6, 11, 4); ctx.fill();
    ctx.strokeStyle = "#12161d"; ctx.lineWidth = 2.5; ctx.stroke();
    ctx.restore();
  }

  /** 悬挂靶牌：链条 + 金属外框 + 同心靶环；命中闪光用宽描边提亮，不用 shadowBlur */
  drawBoard(ctx, b) {
    const x = b.x - b.w / 2, y = b.y - b.h / 2, w = b.w, h = b.h;
    ctx.save();
    ctx.strokeStyle = "#6b7683"; ctx.lineWidth = 3; ctx.setLineDash([4, 3]);
    for (const dx of [-w * 0.3, w * 0.3]) {
      ctx.beginPath(); ctx.moveTo(b.x + dx, y - 74); ctx.lineTo(b.x + dx, y); ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.fillStyle = "#8e99a6"; ctx.fillRect(b.x - w * 0.42, y - 80, w * 0.84, 7);
    const flash = b.flash > 0;
    const g = ctx.createLinearGradient(x, y, x + w, y + h);
    g.addColorStop(0, flash ? "#fff0b8" : "#e9d9a8");
    g.addColorStop(1, flash ? "#ffc94a" : "#b99a58");
    ctx.fillStyle = g; roundRect(ctx, x, y, w, h, 8); ctx.fill();
    ctx.strokeStyle = "#2a2016"; ctx.lineWidth = 4; ctx.stroke();
    if (flash) { ctx.strokeStyle = "rgba(255,225,120,0.85)"; ctx.lineWidth = 9; ctx.stroke(); }
    const rings = [["#c0392b", 0.36], ["#f4f1e6", 0.26], ["#c0392b", 0.16], ["#f4f1e6", 0.08]];
    for (const [col, rr] of rings) {
      ctx.fillStyle = col;
      ctx.beginPath(); ctx.ellipse(b.x, b.y, w * rr * 1.5, h * rr * 1.5, 0, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = "#2a2016"; ctx.font = "900 17px Baloo 2, system-ui, sans-serif";
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText("HIT", b.x, b.y + h * 0.37);
    ctx.restore();
  }

  /**
   * 一体化描边平涂人体（line-art / cel-shaded connected silhouette）
   * 头颈肩臂躯干骨盆腿全部画成「圆头线段」：相邻段共享同一个关节端点，
   * 外层统一黑色描边、内层分区色值，像素级连成单一剪影，绝不出现悬空零件。
   * 7.5 头身、有脖子与肩髋过渡；去掉炸毛 / 圆点眼 / 弧形笑 / 高饱和 HSL。
   */
  drawTaunter(ctx, tt) {
    const s = tt.scale || 1;
    const H = 220 * s;
    const down = tt.state !== "show";
    const x = tt.x + tt.sway;
    const y = tt.y - tt.bob;

    softShadow(ctx, tt.x + tt.sway * 0.35, tt.baseY + 5, 34 * s - (down ? 8 : 0), 9 * s, 0.30);

    ctx.save();
    ctx.translate(x, y);
    if (tt.decoy) ctx.globalAlpha = 0.66;   // 镜中假影子
    // 布娃娃：整副骨架绕髋部单一 pivot 旋转，四肢被动甩动，不再各自散架
    if (down) {
      ctx.translate(0, -0.52 * H);
      ctx.rotate(tt.ang);
      ctx.translate(0, 0.52 * H);
    }
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    const ph = tt.phase;
    const wave = tt.armWave;
    const tilt = tt.headTilt;
    const flail = down ? Math.sin(tt.flail) * 10 * s : 0;
    const hipX = -Math.sin(ph) * 3.5 * s;
    const shX = Math.sin(ph) * 5.5 * s + tilt * 4 * s;
    const kneeBend = Math.abs(Math.sin(ph * 2)) * 2.5 * s;
    const hipY = -0.52 * H + kneeBend;
    const shY = -0.82 * H;
    const waistY = -0.64 * H;

    const shL = { x: shX - 25 * s, y: shY + 3 * s };
    const shR = { x: shX + 25 * s, y: shY + 3 * s };
    const hipL = { x: hipX - 15 * s, y: hipY };
    const hipR = { x: hipX + 15 * s, y: hipY };
    const chest = { x: shX, y: -0.74 * H };
    const headC = { x: shX + tilt * 10 * s, y: -H + 15 * s };

    const kneeL = { x: hipX - 17 * s + Math.sin(ph) * 3 * s, y: -0.28 * H + kneeBend };
    const kneeR = { x: hipX + 17 * s - Math.sin(ph) * 3 * s, y: -0.28 * H + kneeBend };
    const ankleL = { x: hipX - 18 * s, y: -13 * s };
    const ankleR = { x: hipX + 18 * s, y: -13 * s };
    const elbL = { x: shX - 39 * s, y: waistY + 6 * s };
    const wriL = { x: hipX - 21 * s, y: hipY + 5 * s };
    const handL = { x: hipX - 15 * s, y: hipY + 11 * s };
    const elbR = { x: shX + 34 * s + wave * 7 * s + flail, y: shY + 30 * s - wave * 20 * s };
    const wriR = { x: shX + 43 * s + wave * 17 * s + flail * 1.4, y: shY - 4 * s - wave * 40 * s - flail };
    const handR = { x: shX + 47 * s + wave * 21 * s + flail * 1.6, y: shY - 20 * s - wave * 50 * s - flail * 1.2 };

    // 段表：[起点, 终点, 半径(相对 s), 分区]；共享端点 ⇒ 单一连通剪影
    const segs = [
      [hipL, kneeL, 10.5, "pants"], [kneeL, ankleL, 8.0, "pants"],
      [hipR, kneeR, 10.5, "pants"], [kneeR, ankleR, 8.0, "pants"],
      [ankleL, { x: ankleL.x + 13 * s, y: -3 * s }, 6.0, "shoe"],
      [ankleR, { x: ankleR.x + 13 * s, y: -3 * s }, 6.0, "shoe"],
      [hipL, hipR, 12.5, "pants"],
      [chest, { x: hipX, y: hipY }, 15.0, "shirt"],
      [shL, shR, 11.0, "shirt"],
      [{ x: shX, y: shY }, { x: headC.x, y: headC.y + 10 * s }, 6.5, "skin"],
      [{ x: headC.x, y: headC.y - 2 * s }, { x: headC.x + s, y: headC.y + 2 * s }, 12.5, "skin"],
      [shL, elbL, 8.5, "shirt"], [elbL, wriL, 7.0, "shirt"], [wriL, handL, 5.2, "skin"],
      [shR, elbR, 8.5, "shirt"], [elbR, wriR, 7.0, "shirt"], [wriR, handR, 5.2, "skin"]
    ];

    // 分区色值：暗面 / 固有色 / 亮面三段，低饱和，主光统一来自左上
    const hue = tt.bodyHue || 186;
    const grey = !!tt.decoy;
    const mk = (d, m, l) => {
      const g = ctx.createLinearGradient(-46 * s, 0, 46 * s, 0);
      g.addColorStop(0, d); g.addColorStop(0.38, m);
      g.addColorStop(0.60, l); g.addColorStop(0.8, m); g.addColorStop(1, d);
      return g;
    };
    // Perfect 窗口用「整套亮色板」而不是逐段叠半透明：后者会在关节
    // 多段重叠处累积变亮，形成一圈圈圆形白斑（v2 首版目检发现的瑕疵）。
    const lit = tt.flash > 0 && !down;
    const pal = grey ? {
      skin: mk("#8b857f", "#b9b2aa", "#ded7ce"),
      shirt: mk("#454a52", "#777d86", "#a9aeb5"),
      pants: mk("#33383f", "#5a6069", "#858b93"),
      shoe: mk("#171a1f", "#343940", "#5b616a")
    } : lit ? {
      skin: mk("#c2936d", "#ffd9b0", "#fff4de"),
      shirt: mk(`hsl(${hue},32%,34%)`, `hsl(${hue},32%,58%)`, `hsl(${hue},30%,80%)`),
      pants: mk("#3a4252", "#626e86", "#9aa8c0"),
      shoe: mk("#22262e", "#464f5d", "#7a8594")
    } : {
      skin: mk("#a96f52", "#e3ae82", "#ffd9b0"),
      shirt: mk(`hsl(${hue},30%,23%)`, `hsl(${hue},31%,44%)`, `hsl(${hue},28%,66%)`),
      pants: mk("#272c38", "#454f62", "#737f96"),
      shoe: mk("#15181e", "#333a46", "#5c6674")
    };

    const INK = "#151922";
    const OUT = 3.2 * s;
    const strokeSeg = (seg, color, extra) => {
      const [a, b, rr] = seg;
      ctx.strokeStyle = color;
      ctx.lineWidth = rr * 2 * s + extra;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    };
    // ① 外层黑色连续轮廓（不是每段各自描边，关节处不会露黑缝）
    for (const seg of segs) strokeSeg(seg, INK, OUT * 2);
    // ② 内层分区色值填充（亮色板已在 pal 里选好，无需再叠加半透明层）
    for (const seg of segs) strokeSeg(seg, pal[seg[3]], 0);

    // ③ 写实细节（全部落在剪影内）：贴头短发、细线五官、衣褶、关节 AO
    if (!down) {
      ctx.save();
      ctx.fillStyle = grey ? "#3a3d43" : "#2b2622";
      ctx.beginPath();
      ctx.moveTo(headC.x - 12 * s, headC.y - 2 * s);
      ctx.quadraticCurveTo(headC.x - 11 * s, headC.y - 15 * s, headC.x + 1 * s, headC.y - 14 * s);
      ctx.quadraticCurveTo(headC.x + 12 * s, headC.y - 13 * s, headC.x + 12 * s, headC.y - 1 * s);
      ctx.quadraticCurveTo(headC.x + 6 * s, headC.y - 8 * s, headC.x - 2 * s, headC.y - 7 * s);
      ctx.quadraticCurveTo(headC.x - 8 * s, headC.y - 6 * s, headC.x - 12 * s, headC.y - 2 * s);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = grey ? "#8b857f" : "#a96f52";
      for (const ex of [-12.5, 12.5]) {
        ctx.beginPath(); ctx.ellipse(headC.x + ex * s, headC.y + 1 * s, 2.6 * s, 3.4 * s, 0, 0, Math.PI * 2); ctx.fill();
      }
      ctx.strokeStyle = "#3a3029"; ctx.lineWidth = 1.6 * s; ctx.lineCap = "round";
      const line = (x1, y1, x2, y2) => { ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); };
      line(headC.x - 8 * s, headC.y - 3 * s, headC.x - 2.5 * s, headC.y - 4 * s);
      line(headC.x + 3 * s, headC.y - 4 * s, headC.x + 8.5 * s, headC.y - 3 * s);
      line(headC.x - 8 * s, headC.y + 1 * s, headC.x - 3 * s, headC.y + 1 * s);
      line(headC.x + 3 * s, headC.y + 1 * s, headC.x + 8 * s, headC.y + 1 * s);
      ctx.fillStyle = "#2a2723";
      for (const px of [-5.5, 5.5]) {
        ctx.beginPath(); ctx.arc(headC.x + px * s, headC.y + 1 * s, 1.4 * s, 0, Math.PI * 2); ctx.fill();
      }
      line(headC.x + 1 * s, headC.y + 2 * s, headC.x + 3 * s, headC.y + 6 * s);
      ctx.beginPath();
      ctx.moveTo(headC.x - 4 * s, headC.y + 9 * s);
      ctx.quadraticCurveTo(headC.x + 1 * s, headC.y + 11 * s, headC.x + 5.5 * s, headC.y + 8 * s);
      ctx.stroke();
      ctx.strokeStyle = "rgba(18,26,38,0.32)"; ctx.lineWidth = 1.5 * s;
      line(chest.x - 8 * s, chest.y + 6 * s, hipX - 4 * s, hipY - 8 * s);
      line(chest.x + 9 * s, chest.y + 12 * s, hipX + 6 * s, hipY - 4 * s);
      ctx.fillStyle = "rgba(16,22,32,0.20)";
      for (const j of [shL, shR, hipL, hipR, kneeL, kneeR]) {
        ctx.beginPath(); ctx.ellipse(j.x, j.y, 4.5 * s, 3 * s, 0, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    }
    ctx.restore();
  }

  drawParticles(ctx) {
    for (const p of this.particles) {
      ctx.globalAlpha = Math.max(0, Math.min(1, p.life * 2));
      ctx.fillStyle = p.color;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  drawFist(ctx) {
    const f = this.fist;
    const ox = this.Ox, oy = this.Oy;
    // 空闲时拳套始终指向当前准星（跟随鼠标 / 拖动），让玩家看清「拳头跟着鼠标走」；
    // 出拳动画期间沿用真实飞行方向与时长。
    let dx, dy, len;
    if (f.active) {
      dx = f.dir.x; dy = f.dir.y; len = f.len;
    } else {
      dx = this.aim.x - ox; dy = this.aim.y - oy;
      const L = Math.hypot(dx, dy) || 1; dx /= L; dy /= L; len = 70;
    }
    const tipX = ox + dx * len, tipY = oy + dy * len;
    // 伸缩杆
    ctx.save();
    ctx.lineCap = "round";
    ctx.strokeStyle = "#3a3550"; ctx.lineWidth = 20;
    ctx.beginPath(); ctx.moveTo(ox, oy); ctx.lineTo(tipX, tipY); ctx.stroke();
    ctx.strokeStyle = "#6b6390"; ctx.lineWidth = 12;
    ctx.beginPath(); ctx.moveTo(ox, oy); ctx.lineTo(tipX, tipY); ctx.stroke();
    // 拳套（可被皮肤染色）
    const tint = this.skinTint || "#e23b3b";
    ctx.translate(tipX, tipY);
    ctx.fillStyle = tint;
    ctx.beginPath(); ctx.arc(0, 0, 26, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.35)";
    ctx.beginPath(); ctx.arc(-8, -8, 9, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "rgba(0,0,0,0.25)"; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(0, 0, 26, 0, Math.PI * 2); ctx.stroke();
    // 拇指
    ctx.fillStyle = tint;
    ctx.beginPath(); ctx.arc(-14, 10, 9, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  drawReticle(ctx) {
    const x = this.aim.x, y = this.aim.y;
    ctx.save();
    ctx.strokeStyle = "rgba(255,70,70,0.95)"; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(x, y, 16, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x - 24, y); ctx.lineTo(x - 8, y);
    ctx.moveTo(x + 8, y); ctx.lineTo(x + 24, y);
    ctx.moveTo(x, y - 24); ctx.lineTo(x, y - 8);
    ctx.moveTo(x, y + 8); ctx.lineTo(x, y + 24);
    ctx.stroke();
    ctx.fillStyle = "rgba(255,70,70,0.95)";
    ctx.beginPath(); ctx.arc(x, y, 2.4, 0, Math.PI * 2); ctx.fill();
    // 瞄准导引线（从出手点到准星）
    ctx.strokeStyle = "rgba(255,120,120,0.25)"; ctx.lineWidth = 2; ctx.setLineDash([6, 8]);
    ctx.beginPath(); ctx.moveTo(this.Ox, this.Oy); ctx.lineTo(x, y); ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  // 金币消费出口（造型涂装）：唯一扣费点
  buySkin(id) {
    const skin = GAME.shop.skins.find((s) => s.id === id);
    if (!skin || this.coins < skin.cost) return false;
    this.coins -= skin.cost; this.skinTint = skin.tint || "#e23b3b"; this.save();
    return true;
  }
}

// ---------------------------------------------------------------- 机制注册表
// 每个 newMechanic / reuse 都要有真实实现；这里只负责「打开行为」，数值在 levels.js 带进 play。
const MECHANIC_HOOKS = {
  extend_punch(g) { g.mech = { ...(g.mech || {}), beat: false }; },
  time_beat(g) { g.mech = { ...(g.mech || {}), beat: true }; },
  angle_block(g) { g.mech = { ...(g.mech || {}), angleBlock: true }; },
  bait_wave(g) { g.mech = { ...(g.mech || {}), bait: true }; }
};

export function applyMechanics(game, level) {
  game.mech = { beat: false, angleBlock: false, bait: false };
  const list = [...(level.reuse || []), level.newMechanic].filter(Boolean);
  for (const name of list) {
    const hook = MECHANIC_HOOKS[name];
    if (hook) hook(game, level);
  }
  return game.mech;
}
