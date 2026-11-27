// src/core/physics.js — 轻量运动学助手：加速度/摩擦/重力/弹簧跟随/缓动/挤压拉伸
// 定位：消除「恒速瞬起瞬停、落地无缓冲」的僵硬感。一般休闲动作游戏用这一层就够；
// 只有需要真实刚体效果（堆叠/斜面滚动/多体碰撞/布料）才引 Matter.js 等物理引擎
// （本地 lib/，禁 CDN），判定标准见 references/game-feel.md §3。
// 禁忌：动作中途禁止瞬跳——一切位移动画先过缓动或弹簧（红线 24 的实现基座）。

/** 缓动函数族：位移插值一律用这些，禁止线性硬走位 */
export const Ease = {
  outCubic: (t) => 1 - Math.pow(1 - t, 3),
  inOutQuad: (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
  /** 回弹落地：UI 弹窗、徽章弹出、轻微过冲的位移 */
  outBack: (t) => {
    const c = 1.70158;
    const u = t - 1;
    return 1 + (c + 1) * u * u * u + c * u * u;
  },
  /** 弹性过冲：金币飞入、计数跳动这类「活」反馈 */
  outElastic: (t) => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    return Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1;
  }
};

/**
 * 水平运动体：加速度起步、摩擦滑行停步——键盘/触屏方向键的手感基座。
 * accelTime ≈ 0.1~0.18s（起步有惯性），frictionTime ≈ 0.14~0.25s（松手滑一小段）。
 */
export class Mover {
  constructor({ maxSpeed, accelTime = 0.12, frictionTime = 0.18 }) {
    this.maxSpeed = maxSpeed;
    this.accel = maxSpeed / Math.max(accelTime, 0.01);
    this.friction = maxSpeed / Math.max(frictionTime, 0.01);
    this.vx = 0;
  }

  /** axis ∈ {-1, 0, 1}；返回本帧速度（供 x += vx * dt） */
  update(dt, axis) {
    if (axis !== 0) {
      this.vx += axis * this.accel * dt;
      if (this.vx > this.maxSpeed) this.vx = this.maxSpeed;
      if (this.vx < -this.maxSpeed) this.vx = -this.maxSpeed;
    } else {
      const s = Math.sign(this.vx);
      this.vx -= s * this.friction * dt;
      if (Math.sign(this.vx) !== s) this.vx = 0;   // 过零即停，防反向抖动
    }
    return this.vx;
  }
}

/**
 * 阻尼弹簧跟随：带轻微过冲的「活」跟随——相机、指针跟随物体、HUD 摆动。
 * stiffness 越大跟得越紧，damping 越小过冲越明显（170/14 是温和的默认值）。
 */
export class Spring {
  constructor({ stiffness = 170, damping = 14 } = {}) {
    this.k = stiffness;
    this.d = damping;
    this.v = 0;
  }

  follow(cur, target, dt) {
    const a = (target - cur) * this.k - this.v * this.d;
    this.v += a * dt;
    return cur + this.v * dt;
  }

  reset() { this.v = 0; }
}

/**
 * 冲击挤压（squash & stretch，动画十二原则之一）：
 * 接住/落地/受击瞬间以 strength 起始，随时间弹回 1，中途带反向过冲（果冻感）。
 * 用法：draw 前取 { sx, sy } 作用在绘制锚点（脚底/底部）上，禁止缩放中心悬空。
 */
export function squash(strength, t, duration = 0.22) {
  const p = Math.max(0, Math.min(1, t / duration));
  const k = strength * (1 - Ease.outBack(p));
  return { sx: 1 + k, sy: 1 - k };
}
