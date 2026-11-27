// src/game/input.js — 键鼠 + 触屏统一输入（玩法只读 axis / pointerX,Y，不关心来源）
// 规则：键盘左右键移动准星；指针（鼠标拖动 / 触屏拖动）直接给设计坐标瞄准；
//       点击 / 轻触 / 空格 = 出拳（onFire）。玩法侧不关心具体来源。
import { GAME } from "config/game.config.js";

const LEFT = new Set(["ArrowLeft", "a", "A"]);
const RIGHT = new Set(["ArrowRight", "d", "D"]);
const UP = new Set(["ArrowUp", "w", "W"]);
const DOWN = new Set(["ArrowDown", "s", "S"]);
const FIRE = new Set([" ", "Spacebar", "f", "F"]);
const PAUSE = new Set(["Escape", "p", "P"]);

export class Input {
  constructor(stageEl, { onPause, onFirstAction, onFire } = {}) {
    this.stage = stageEl;
    this.onPause = onPause;
    this.onFirstAction = onFirstAction;
    this.onFire = onFire;
    this.keys = { left: false, right: false, up: false, down: false };
    this.pointerX = null;       // 设计坐标（0..1280），null 表示当前无指针瞄准
    this.pointerY = null;
    this.aimActive = false;     // 指针事件是否激活（激活后用指针坐标，否则用键盘 axis 移动准星）
    this.dragging = false;
    this.used = false;          // 玩家是否已经操作过（新手引导据此推进）
    this._bind();
  }

  get axis() {
    return (this.keys.right ? 1 : 0) - (this.keys.left ? 1 : 0);
  }
  get vaxis() {
    return (this.keys.down ? 1 : 0) - (this.keys.up ? 1 : 0);
  }

  _markUsed() {
    if (this.used) return;
    this.used = true;
    if (this.onFirstAction) this.onFirstAction();
  }

  _fire() {
    this._markUsed();
    if (this.onFire) this.onFire();
  }

  _bind() {
    this._onKeyDown = (e) => {
      if (LEFT.has(e.key)) { this.keys.left = true; this._markUsed(); e.preventDefault(); }
      else if (RIGHT.has(e.key)) { this.keys.right = true; this._markUsed(); e.preventDefault(); }
      else if (UP.has(e.key)) { this.keys.up = true; this._markUsed(); e.preventDefault(); }
      else if (DOWN.has(e.key)) { this.keys.down = true; this._markUsed(); e.preventDefault(); }
      else if (FIRE.has(e.key)) { this._fire(); e.preventDefault(); }
      else if (PAUSE.has(e.key)) { if (this.onPause) this.onPause(); e.preventDefault(); }
    };
    this._onKeyUp = (e) => {
      if (LEFT.has(e.key)) this.keys.left = false;
      else if (RIGHT.has(e.key)) this.keys.right = false;
      else if (UP.has(e.key)) this.keys.up = false;
      else if (DOWN.has(e.key)) this.keys.down = false;
    };
    this._onBlur = () => {
      this.keys.left = this.keys.right = this.keys.up = this.keys.down = false;
      this.pointerX = this.pointerY = null; this.dragging = false;
    };

    window.addEventListener("keydown", this._onKeyDown);
    window.addEventListener("keyup", this._onKeyUp);
    window.addEventListener("blur", this._onBlur);

    const canvas = this.stage.querySelector("canvas") || this.stage;
    const toDesign = (clientX, clientY) => {
      const r = canvas.getBoundingClientRect();
      const x = ((clientX - r.left) / Math.max(r.width, 1)) * GAME.design.width;
      const y = ((clientY - r.top) / Math.max(r.height, 1)) * GAME.design.height;
      return { x, y };
    };

    this._onMove = (e) => {
      // 鼠标悬停即瞄准（无需按住）；触屏仅在按住时跟随
      if (e.pointerType === "mouse" || this.dragging) {
        const p = toDesign(e.clientX, e.clientY);
        this.pointerX = p.x; this.pointerY = p.y; this.aimActive = true;
      }
    };
    this._onDown = (e) => {
      if (e.target.closest && e.target.closest("button")) return;  // 不抢按钮点击
      this.dragging = true;
      const p = toDesign(e.clientX, e.clientY);
      this.pointerX = p.x; this.pointerY = p.y; this.aimActive = true;
      this._markUsed();
      if (e.pointerType !== "touch") this._fire();   // 鼠标：按下即出拳
    };
    this._onUp = (e) => {
      if (e.pointerType === "touch" && this.dragging) this._fire();  // 触屏：抬起（点了）即出拳
      this.dragging = false;
    };

    canvas.addEventListener("pointerdown", this._onDown);
    window.addEventListener("pointermove", this._onMove);
    window.addEventListener("pointerup", this._onUp);
    window.addEventListener("pointercancel", this._onUp);
  }

  /** 触屏方向键（DOM 按钮）：按住生效，抬起失效 */
  bindPad(btn, dir) {
    if (!btn) return;
    const on = (e) => {
      e.preventDefault();
      if (dir === "left") this.keys.left = true;
      else if (dir === "right") this.keys.right = true;
      else if (dir === "up") this.keys.up = true;
      else if (dir === "down") this.keys.down = true;
      this._markUsed();
      btn.classList.add("is-on");
    };
    const off = () => {
      if (dir === "left") this.keys.left = false;
      else if (dir === "right") this.keys.right = false;
      else if (dir === "up") this.keys.up = false;
      else if (dir === "down") this.keys.down = false;
      btn.classList.remove("is-on");
    };
    btn.addEventListener("pointerdown", on);
    btn.addEventListener("pointerup", off);
    btn.addEventListener("pointerleave", off);
    btn.addEventListener("pointercancel", off);
  }

  destroy() {
    window.removeEventListener("keydown", this._onKeyDown);
    window.removeEventListener("keyup", this._onKeyUp);
    window.removeEventListener("blur", this._onBlur);
    window.removeEventListener("pointermove", this._onMove);
    window.removeEventListener("pointerup", this._onUp);
    window.removeEventListener("pointercancel", this._onUp);
  }
}

/** 触摸设备才显示方向键（PC 用键盘/鼠标拖动） */
export function isTouchDevice() {
  return (navigator.maxTouchPoints || 0) > 0 || "ontouchstart" in window;
}
