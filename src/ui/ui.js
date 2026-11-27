// src/ui/ui.js — 全部 UI 组件（HUD / 开屏 / 覆盖层 / 引导 / 提示）
// 原则：结构在 index.html，文字全部走 t()，样式全在 styles.css；不做分享面板。
import { t, applyStatic } from "core/i18n.js";

const $ = (id) => document.getElementById(id);

export class UI {
  constructor() {
    this.el = {
      boot: $("boot"), bootFill: $("boot-fill"), bootPct: $("boot-pct"), bootTip: $("boot-tip"),
      hud: $("hud"), level: $("hud-level"), score: $("hud-score"), coins: $("hud-coins"), goal: $("hud-goal"),
      barFill: $("hud-bar-fill"), hearts: $("hud-hearts"),
      keybar: $("keybar"), keyMove: $("keybar-move"), keyPause: $("keybar-pause"),
      hint: $("hint"), hintText: $("hint-text"),
      touch: $("touch"), padLeft: $("pad-left"), padRight: $("pad-right"),
      toast: $("toast"), banner: $("banner"),
      menu: $("ov-menu"), pause: $("ov-pause"), over: $("ov-over"), clear: $("ov-clear"),
      clearRank: $("clear-rank"), clearEyebrow: $("clear-eyebrow"), clearTitle: $("clear-title"),
      clearLevel: $("clear-level-name"), clearDown: $("clear-down"), clearPerfect: $("clear-perfect"),
      clearGain: $("clear-gain"), clearTotal: $("clear-total"), clearCoins: $("clear-coins"),
      clearHint: $("clear-hint"), clearTimer: $("clear-timer-fill"), btnNext: $("btn-next"),
      overScore: $("over-score"), overBest: $("over-best"), overCoins: $("over-coins"),
      btnPlay: $("btn-play"), btnResume: $("btn-resume"), btnRetry: $("btn-retry"),
      btnHome: $("btn-home"), btnRevive: $("btn-revive"), btnDouble: $("btn-double"),
      btnAssist: $("btn-assist"), assistBadge: $("assist-badge"),
      btnPause: $("btn-pause"), btnSound: $("btn-sound"), menuTitle: $("menu-title")
    };
    this._handlers = new Map();
    this._bannerTimer = 0;
    this._toastTimer = 0;
    applyStatic(document);
    this._bind();
  }

  on(name, fn) {
    if (!this._handlers.has(name)) this._handlers.set(name, []);
    this._handlers.get(name).push(fn);
  }

  _emit(name, data) {
    for (const fn of this._handlers.get(name) || []) fn(data);
  }

  _bind() {
    const click = (el, name) => {
      if (!el) return;
      el.addEventListener("click", (e) => { e.preventDefault(); this._emit(name); });
    };
    click(this.el.btnPlay, "play");
    click(this.el.btnResume, "resume");
    click(this.el.btnNext, "next");
    click(this.el.btnRetry, "retry");
    click(this.el.btnHome, "home");
    click(this.el.btnRevive, "revive");
    click(this.el.btnDouble, "double");
    click(this.el.btnAssist, "assist");
    click(this.el.btnPause, "pause");
    click(this.el.btnSound, "sound");
  }

  // ---------------------------------------------------------------- 开屏
  /** 真实进度：0..1 → 数字百分比 + 进度条（禁止静态假进度） */
  setBoot(p) {
    const pct = Math.max(0, Math.min(1, Number(p) || 0));
    const n = Math.round(pct * 100);
    if (this.el.bootPct) this.el.bootPct.textContent = String(n);
    if (this.el.bootFill) this.el.bootFill.style.width = `${n}%`;
  }

  bootDone() {
    if (!this.el.boot) return;
    this.el.boot.classList.add("is-done");
    setTimeout(() => { this.el.boot.hidden = true; }, 500);
  }

  // ---------------------------------------------------------------- HUD
  showHud(on = true) {
    if (this.el.hud) this.el.hud.hidden = !on;
  }

  setHud({ level = 1, score = 0, coins = 0, caught = 0, goal = 1, lives = 3, maxLives = 3 } = {}) {
    if (this.el.level) this.el.level.textContent = String(level);
    if (this.el.score) this.el.score.textContent = String(score);
    if (this.el.coins) this.el.coins.textContent = String(coins);
    if (this.el.goal) this.el.goal.textContent = `${Math.min(caught, goal)}/${goal}`;
    if (this.el.barFill) this.el.barFill.style.width = `${Math.max(0, Math.min(1, caught / Math.max(goal, 1))) * 100}%`;
    if (this.el.hearts) {
      const shown = Math.max(maxLives, lives);
      if (this.el.hearts.childElementCount !== shown) {
        this.el.hearts.textContent = "";
        for (let i = 0; i < shown; i += 1) {
          const s = document.createElement("span");
          s.className = "heart";
          s.textContent = "♥";
          this.el.hearts.appendChild(s);
        }
      }
      [...this.el.hearts.children].forEach((s, i) => s.classList.toggle("is-off", i >= lives));
    }
  }

  /**
   * 助攻按钮三态（次数常显，用光不消失）：
   *   ready  有次数 → 徽标显示剩余数，点击消耗
   *   refill 用光且还有补充额度 → 徽标显示 +N，点击走激励视频
   *   empty  本局补充额度用尽 → 禁用，徽标显示 0
   */
  setAssist({ left = 0, canRefill = false, refillSize = 3 } = {}) {
    const btn = this.el.btnAssist;
    if (!btn) return;
    const state = left > 0 ? "ready" : canRefill ? "refill" : "empty";
    btn.dataset.state = state;
    btn.disabled = state === "empty";
    if (this.el.assistBadge) this.el.assistBadge.textContent = state === "refill" ? `+${refillSize}` : String(left);
    btn.setAttribute("aria-label", t(state === "refill" ? "btn.assistRefill" : "btn.assist", { n: state === "refill" ? refillSize : left }));
  }

  // ---------------------------------------------------------------- 覆盖层
  _open(el, on) {
    if (!el) return;
    el.classList.toggle("is-open", !!on);
  }

  showMenu(on) { this._open(this.el.menu, on); }
  showPause(on) { this._open(this.el.pause, on); }

  showOver({ score = 0, best = 0, coins = 0, canRevive = false, canDouble = false } = {}) {
    if (this.el.overScore) this.el.overScore.textContent = String(score);
    if (this.el.overBest) this.el.overBest.textContent = String(best);
    if (this.el.overCoins) this.el.overCoins.textContent = String(coins);
    if (this.el.btnRevive) this.el.btnRevive.hidden = !canRevive;
    if (this.el.btnDouble) this.el.btnDouble.hidden = !canDouble;
    this._open(this.el.over, true);
  }

  hideOver() { this._open(this.el.over, false); }
  hideAll() { this.showMenu(false); this.showPause(false); this.hideOver(); this.hideClear(); this.setClearBusy(false); }

  // ---------------------------------------------------------------- 过关结算
  /**
   * 过关反馈：本关统计 + 评价 + 总分 + 「下一关」按钮 + 自动倒计时。
   * 显示期间世界冻结在 state="clear"，由 Game.update() 走倒计时推进，
   * 或由玩家点「下一关」立即推进；两条路都走幂等的 Game.advanceLevel()。
   */
  showClear({ level = 1, levelName = "", rank = "B", eyebrow = "", down = 0, goal = 1,
              perfect = 0, gain = 0, total = 0, coins = 0, isLast = false, seconds = 3.2 } = {}) {
    const set = (el, v) => { if (el) el.textContent = String(v); };
    set(this.el.clearRank, rank);
    set(this.el.clearEyebrow, eyebrow || t("clear.eyebrow"));
    set(this.el.clearTitle, isLast ? t("clear.allTitle") : t("clear.title", { n: level }));
    set(this.el.clearLevel, levelName);
    set(this.el.clearDown, `${down}/${goal}`);
    set(this.el.clearPerfect, perfect);
    set(this.el.clearGain, `+${gain}`);
    set(this.el.clearTotal, total);
    set(this.el.clearCoins, coins);
    set(this.el.btnNext, isLast ? t("clear.again") : t("btn.next"));
    if (this.el.clear) this.el.clear.classList.toggle("is-last", !!isLast);
    this.setClearBusy(false);
    this.setClearCountdown(seconds, seconds, isLast);
    this._open(this.el.clear, true);
  }

  hideClear() { this._open(this.el.clear, false); }

  /** 点了继续 / 开始切场：锁住按钮，把倒计时文案换成「正在进入下一关」 */
  setClearBusy(on) {
    if (!this.el.clear) return;
    this.el.clear.classList.toggle("is-busy", !!on);
    if (on && this.el.clearHint) this.el.clearHint.textContent = t("clear.busy");
  }

  /** 每帧刷新倒计时文案与进度条；left / total 单位为秒 */
  setClearCountdown(left, total, isLast = false) {
    if (this.el.clearHint) {
      this.el.clearHint.textContent = t(isLast ? "clear.againIn" : "clear.nextIn", { n: Math.max(1, Math.round(left)) });
    }
    if (this.el.clearTimer) {
      const pct = total > 0 ? Math.max(0, Math.min(1, left / total)) * 100 : 0;
      this.el.clearTimer.style.width = `${pct}%`;
    }
  }

  // ---------------------------------------------------------------- 提示
  banner(text, ms = 1500) {
    if (!this.el.banner) return;
    this.el.banner.textContent = text;
    this.el.banner.classList.add("is-open");
    clearTimeout(this._bannerTimer);
    this._bannerTimer = setTimeout(() => this.el.banner.classList.remove("is-open"), ms);
  }

  /** 过关结算时收掉开场横幅，避免两条提示叠在一起 */
  hideBanner() {
    if (!this.el.banner) return;
    clearTimeout(this._bannerTimer);
    this.el.banner.classList.remove("is-open");
  }

  toast(text, ms = 1800) {
    if (!this.el.toast) return;
    this.el.toast.textContent = text;
    this.el.toast.classList.add("is-open");
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => this.el.toast.classList.remove("is-open"), ms);
  }

  // ---------------------------------------------------------------- 新手引导
  /** 底部按键图例：随引导阶段出现/变淡/退出 */
  keybar(on, { dim = false } = {}) {
    if (!this.el.keybar) return;
    this.el.keybar.classList.toggle("is-open", !!on);
    this.el.keybar.classList.toggle("is-dim", !!dim);
    if (this.el.keyMove) this.el.keyMove.textContent = t("key.left");
    if (this.el.keyPause) this.el.keyPause.textContent = t("key.pause");
  }

  /** 游戏内手势提示：照做后由调用方关闭 */
  hint(on, text = "", { x = 640, y = 470 } = {}) {
    if (!this.el.hint) return;
    if (text && this.el.hintText) this.el.hintText.textContent = text;
    this.el.hint.style.left = `${x}px`;
    this.el.hint.style.top = `${y}px`;
    this.el.hint.classList.toggle("is-open", !!on);
  }

  setTouch(on) {
    if (this.el.touch) this.el.touch.classList.toggle("is-on", !!on);
  }

  setMuted(muted) {
    document.body.classList.toggle("is-muted", !!muted);
    if (this.el.btnSound) {
      this.el.btnSound.setAttribute("aria-label", muted ? t("btn.soundOn") : t("btn.soundOff"));
    }
  }

  setTitle(text) {
    if (this.el.menuTitle) this.el.menuTitle.textContent = text;
  }

  /** 广告按钮可用性：频控外隐藏，点了没填充就提示，绝不白送奖励 */
  setAdButtons(canRevive, canDouble) {
    if (this.el.btnRevive) this.el.btnRevive.hidden = !canRevive;
    if (this.el.btnDouble) this.el.btnDouble.hidden = !canDouble;
  }
}
