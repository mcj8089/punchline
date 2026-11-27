// src/main.js — 启动编排：域名锁 → 主题 → 词条 → 预载（真实百分比）→ SDK → 游戏 → 输入/UI 绑定
import { GAME } from "config/game.config.js";
import { applyTheme } from "art/theme.js";
import { enforceDomainLock } from "core/domainlock.js";
import { applyStatic, t } from "core/i18n.js";
import { preloadArt } from "core/assets.js";
import { createViewport } from "core/viewport.js";
import { Animator } from "core/animator.js";
import { GameAudio } from "core/audio.js";
import { Ads } from "core/ads.js";
import { Assist } from "core/assist.js";
import { UI } from "ui/ui.js";
import { Game } from "game/main.js";
import { Input, isTouchDevice } from "game/input.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 视口适配：逻辑坐标固定 1280×720，映射层自适应（contain/cover + 真实像素比 + 安全区） */
let viewport = null;
function fitStage() {
  viewport = createViewport(GAME.design, {
    fit: GAME.design.fit,
    safe: GAME.design.safe,
    maxPixelRatio: GAME.design.maxPixelRatio
  });
  return viewport;
}

async function loadManifest() {
  try {
    const res = await fetch(GAME.frames.manifest, { cache: "no-store" });
    if (!res.ok) throw new Error(String(res.status));
    return await res.json();
  } catch (err) {
    console.warn("[boot] 帧清单读取失败，按空清单启动：", err?.message || err);
    return { dir: GAME.frames.dir, ext: GAME.frames.ext, characters: {}, fx: {} };
  }
}

async function boot() {
  fitStage();

  applyTheme(GAME.theme);
  applyStatic(document);

  const ui = new UI();
  ui.setBoot(0);
  ui.setTitle(t("brand.name"));

  // 域名锁：未授权域名 3 秒后跳 pipygames.com，期间给可见提示（不阻断初始化）
  enforceDomainLock(() => {
    ui.toast(t("toast.redirect"), 3200);
  });

  const started = performance.now();
  const manifest = await loadManifest();
  const { images, missing } = await preloadArt(GAME, manifest, (p) => ui.setBoot(p));
  if (missing.length) console.info(`[boot] ${missing.length} 个资源未就绪（占位或未生成）`);

  const audio = new GameAudio(GAME.audio).build();
  const ads = new Ads(GAME.ads);
  const sdkOk = await ads.init();
  if (!sdkOk) console.info("[boot] pipysdk 未就绪，广告入口自动隐藏");

  const animator = new Animator({ images, manifest });
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-label", GAME.name);
  document.getElementById("game-root").appendChild(canvas);

  const touch = isTouchDevice();
  const game = new Game({ canvas, ui, audio, ads, animator, input: null, isTouch: touch, viewport, images });
  // 视口变化（含旋转、地址栏伸缩）时只重建画布后备分辨率，逻辑坐标不变
  viewport.onChange(() => game.resize());
  const input = new Input(document.getElementById("stage"), {
    onPause: () => game.togglePause(),
    onFirstAction: () => audio.unlock(),
    onFire: () => game.fire()
  });
  game.input = input;

  // 触屏：显示方向键并绑定到同一输入状态
  if (touch) {
    ui.setTouch(true);
    input.bindPad(document.getElementById("pad-left"), "left");
    input.bindPad(document.getElementById("pad-right"), "right");
  }

  // 解锁音频（自动播放策略）：**不摘监听**。BGM 被浏览器拦截时，
  // 每次后续交互都会重试直到真正起播——只试一次就摘监听会让游戏永远无声。
  const unlock = () => audio.unlock();
  window.addEventListener("pointerdown", unlock);
  window.addEventListener("keydown", unlock);

  // 广告期间暂停 + 静音，结束后恢复
  ads.onStart(() => {
    audio.suspend();
    if (game.state === "play") { game.pause(); game._resumeAfterAd = true; }
  });
  ads.onEnd(() => {
    audio.restore();
    if (game._resumeAfterAd) { game._resumeAfterAd = false; game.resume(); }
  });

  // UI → 游戏指令
  ui.on("play", () => { audio.play("click"); game.startRun(); });
  ui.on("resume", () => { audio.play("click"); game.resume(); });
  ui.on("next", () => { audio.play("click"); game.advanceLevel(); });
  ui.on("pause", () => { audio.play("click"); game.pause(); });
  ui.on("home", () => {
    audio.play("click");
    ui.hideOver();
    ui.showHud(false);
    ui.keybar(false);
    ui.hint(false);
    game.state = "menu";
    ui.showMenu(true);
  });
  ui.on("retry", () => { audio.play("click"); game.startRun(); });
  ui.on("revive", () => { audio.play("click"); game.revive(); });
  ui.on("double", () => { audio.play("click"); game.doubleCoins(); });
  ui.on("assist", () => { audio.play("click"); game.assistAction(); });
  ui.on("sound", () => {
    const muted = audio.toggleMute();
    ui.setMuted(muted);
    ui.toast(muted ? t("toast.audioOff") : t("toast.audioOn"), 1200);
    if (!muted) audio.play("click");
  });
  ui.setMuted(audio.muted);
  ui.setAssist(new Assist(GAME.ads.assists).snapshot());   // 首屏按配置显示初始次数，别写死 DOM

  // 切后台自动暂停，避免回来时血条已经空了（dt 在主循环里已被夹紧，不会瞬移）
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && game.state === "play") {
      game.pause();
      audio.suspend?.();
    }
  });

  // 主循环：performance.now 驱动（后台节流不影响状态机一致性）
  // 同时采「render() 自身耗时」：内存/软渲染环境下 rAF 的 fps 会被抢占，读数不可信，
  // 而同步执行的耗时中位数不受调度影响（验收口径，smoke 优先读它）。
  let last = performance.now();
  const renderSamples = [];
  const frame = (now) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    game.update(dt);
    const t0 = performance.now();
    game.render();
    const cost = performance.now() - t0;
    if (game.state === "play") {
      renderSamples.push(cost);
      if (renderSamples.length > 240) renderSamples.shift();   // 只留最近 240 帧
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  // 开屏至少停留 600ms，避免 0→100 闪一下就消失
  await sleep(Math.max(0, 600 - (performance.now() - started)));
  ui.setBoot(1);
  ui.bootDone();
  ui.showHud(false);
  ui.showMenu(true);

  // 调试与冒烟契约：tools/smoke.cjs 只认这一份接口。
  // 别让测试去翻 game.catcher / game.items 这类内部字段——换玩法时它们一定会改名。
  window.PipyGame = {
    api: 1,
    game, ui, audio, ads, input, manifest, viewport,
    debug: {
      start: () => { game.startRun(); return game.state; },
      snapshot: () => game.snapshot(),
      pause: () => { game.pause(); return game.state; },
      resume: () => { game.resume(); return game.state; },
      // 性能口径：render() 耗时中位数（预算 24ms @60fps 留 40% 余量），别用 rAF fps
      perf: () => {
        const s = renderSamples.slice().sort((a, b) => a - b);
        return { medianMs: s.length ? s[s.length >> 1] : 0, frames: s.length };
      }
    }
  };
}

boot().catch((err) => {
  console.error("[boot] 启动失败", err);
  const tip = document.getElementById("boot-tip");
  if (tip) tip.textContent = "Load failed";
});
