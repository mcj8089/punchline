// config/game.config.js — PUNCHLINE / 一拳收声 全局配置
// 数值、文案键、资产表的唯一来源。逻辑坐标系恒为 1280×720（src/core/viewport.js 负责映射）。
export const GAME = {
  id: "punchline",
  name: "PUNCHLINE",
  nameZh: "一拳收声",
  slug: "punchline",
  version: "1.0.0",

  // 身份四元组（Step 1.5 归类结果，详见 .analysis/genre.md）
  // 主类 arcade：单动词、单屏、失败 <1s 重来；副类 shooter 只加「瞄准精度」一层，
  // 不引入弹幕/擦弹等与核心动词无关的约束。
  identity: {
    genre: "arcade",
    hook: "擂台中央那个一直扭着显摆的家伙不用你追：把准星压在他换拍的那一下，一记伸到任意距离的弹簧拳替他把狠话收回去",
    verb: "extend_punch",
    world: "toy",
    signature: "拳长实时跟着准星距离伸缩，踩中舞步换拍的瞬间才触发慢镜与加倍布娃娃飞出",
    tone: "轻快 / 贱萌 / 爽脆",
    worldRule: ""
  },

  design: {
    width: 1280,
    height: 720,
    fit: "bleed",
    safe: 0.05,
    maxPixelRatio: 3
  },

  // 用户 Step 0 选择：2.5D 立体手绘（不是默认 3D 卡通），见 .analysis/decisions.md
  // v2 返工裁决（.analysis/level-redesign.md §4.5）：人物为「线条状」——
  // 一体化连续轮廓 + 黑色外描边 + 内部色值填充（line-art / cel-shaded connected silhouette）。
  // 头颈肩臂躯干骨盆腿共享关节端点，同一 Path2D 求并集 → 肢体绝不悬空；
  // 动作仍由同一套程序化骨架实时驱动，跨帧 100% 一致，故 framing 为 live。
  art: {
    style: "2.5d",
    framing: "live",
    uiPreset: "candy-pop",
    styleLock: "2.5D hand-painted stage with realistic material pass; character = one connected ink-outlined silhouette, black outer border, cel-shaded color values inside, 7.5-head realistic proportions, no cartoon symbols, consistent rig across frames",
    poster: "poster.jpg"
  },

  theme: { world: "toy", hue: 268 },

  // 逐帧资产清单（角色走 live 程序化渲染，故留空；交付校验仅 WARN）
  frames: {
    dir: "assets/images/frames/",
    manifest: "assets/images/frame-manifest.json",
    canvas: 512,
    baseline: 20,
    ext: "webp"
  },

  // 一关一张独立背景（8 关 8 张，手绘底 + 写实材质增强），预载由 core/assets.js 自动遍历
  images: {
    dir: "assets/images/",
    backgrounds: [
      "bg_rooftop_gym.png", "bg_brick_alley.png", "bg_vent_deck.png", "bg_loading_bay.png",
      "bg_studio_stage.png", "bg_mirror_backstage.png", "bg_neon_skywalk.png", "bg_final_dome.png"
    ]
  },

  audio: {
    dir: "assets/audio/",
    master: 0.8,
    bgm: "bgm_main.wav",
    bgmStyle: "arcade",
    bpm: 132,
    files: {
      click: "sfx_click.wav",
      aim: "sfx_aim.wav",
      punch: "sfx_punch.wav",
      impact: "sfx_impact.wav",
      perfect: "sfx_perfect.wav",
      knockdown: "sfx_knockdown.wav",
      miss: "sfx_miss.wav",
      block: "sfx_block.wav",
      spring: "sfx_spring.wav",
      win: "sfx_win.wav",
      lose: "sfx_lose.wav"
    }
  },

  ads: {
    revive: "revive",
    doubleCoins: "doubleCoins",
    assist: "assist",
    stageClear: "stageClear",
    assists: { perRun: 3, refill: 3, maxRefillPerRun: 2 },
    interstitial: { skipFirstLevels: 3 }
  },

  // 金币唯一出口：拳套涂装（src/game/main.js::buySkin 是唯一扣费点）
  shop: {
    skins: [
      { id: "classic", cost: 0, tint: null, nameKey: "skin.classic" },
      { id: "ember", cost: 30, tint: "#ff7a3c", nameKey: "skin.ember" },
      { id: "violet", cost: 80, tint: "#8b5cf6", nameKey: "skin.violet" }
    ]
  },

  // 8 个独立场景包：一关一个地方，色板 / 主光 / 边缘光 / 地貌件 / 障碍族全不同。
  // 换章（1→2）整体从自然光街区切到人工光夜场。对应 levels.js 的 scene 字段。
  scenes: {
    "rooftop-gym":      { sky: "#bfe2f7", floor: "#c8a879", grid: "#a3895c", glow: "#fff0d2", key: "#fff0d2", rim: "#8fbcd8", tint: 0 },
    "brick-alley":      { sky: "#e8b79c", floor: "#8e7d70", grid: "#6e5e52", glow: "#ffd9a8", key: "#ffd9a8", rim: "#7f96b8", tint: 1 },
    "vent-deck":        { sky: "#cddde6", floor: "#9aa6ad", grid: "#6f7d85", glow: "#fffbe8", key: "#fffbe8", rim: "#b9d6e4", tint: 2 },
    "loading-bay":      { sky: "#f0a468", floor: "#6d5344", grid: "#4c3a31", glow: "#ffb066", key: "#ffb066", rim: "#6fa8c8", tint: 3 },
    "studio-stage":     { sky: "#3d4a5c", floor: "#5c6878", grid: "#3c4654", glow: "#f2f8ff", key: "#f2f8ff", rim: "#6fa8ff", tint: 4 },
    "mirror-backstage": { sky: "#4a3a36", floor: "#5a463c", grid: "#3c2e28", glow: "#ffe6a8", key: "#ffe6a8", rim: "#d8b0ff", tint: 5 },
    "neon-skywalk":     { sky: "#2c2a52", floor: "#3b3a5c", grid: "#26254a", glow: "#c9a8ff", key: "#c9a8ff", rim: "#4fe0d0", tint: 6 },
    "final-dome":       { sky: "#5a3340", floor: "#6a4538", grid: "#452c26", glow: "#ffd08a", key: "#ffd08a", rim: "#ff9a5c", tint: 7 }
  },

  // P0 保真数值（采集方式与容差见 .analysis/baseline.json）
  play: {
    // 瞄准 / 出拳
    aimOriginX: 640, aimOriginY: 690,   // 拳套出手点（第一人称视角底部中央）
    reticleSpeed: 980,                  // 键盘/触屏方向键移动准星速度（逻辑 px/s）
    fireRadius: 60,                    // 命中宽容半径（仅 fire() 命中判定用；自动锁定出拳已移除）
    lockTime: 0.30,                    // 已弃用：原「自动锁定出拳」参数，现出拳改由玩家主动点击触发
    punchExtendSpeed: 2600,            // 逻辑 px/s：约 0.14s 打完，hitscan 观感
    punchRetractSpeed: 2200,
    punchMaxLen: 820,
    punchCooldownMs: 360,
    hitRadius: 72,                     // 得瑟人躯干命中半径（设计坐标）
    perfectWindowMs: 170,              // 换拍瞬间 ±0.17s 判定 Perfect
    showoffBpm: 120,                   // 得瑟舞步节拍
    fallGravity: 1500,                 // 布娃娃落地重力
    accelTime: 0.12,
    frictionTime: 0.18,
    startingLives: 3,
    coinsPerKnockdown: 1,
    starTimeSec: 24,                   // arcade 单局目标时长（关卡可覆盖）
    spawnPattern: "static_ring",
    speedScale: 1.0,
    assistTimeBonusMs: 2600,           // 助攻：冻结舞步，给一次从容瞄准
    tutorialHitBonus: 1.6,             // 教学关放大命中半径，零失败可能
    clearDelaySec: 2.0,                // 击倒最后一人后先播收尾演出（布娃娃落地/慢动作/镜头回稳）再弹结算
    clearAutoNextSec: 3.2              // 过关结算停留时长；到点自动进下一关，不点按钮也不会卡住
  }
};
