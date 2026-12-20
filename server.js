"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { WebSocket, WebSocketServer } = require("ws");

const root = __dirname;
const port = parsePort(process.env.PORT);
const ROOM_TTL_MS = parseDurationMinutes(process.env.ROOM_TTL_MINUTES, 360);
const rooms = new Map();
const clientMeta = new Map();

function parsePort(value) {
  if (value === undefined || value === "") {
    return 4317;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
    throw new Error(`Invalid PORT: ${value}`);
  }
  return parsed;
}

function parseDurationMinutes(value, fallback) {
  if (value === undefined || value === "") {
    return fallback * 60 * 1000;
  }
  const minutes = Number(value);
  if (!Number.isFinite(minutes) || minutes <= 0) {
    return fallback * 60 * 1000;
  }
  return minutes * 60 * 1000;
}

const MODES = {
  reaction: {
    type: "reaction",
    tag: "反应力 · REACTION",
    title: "谁先心动",
    description: "等中间的信号亮起，再抢先回应。太着急也会判负。",
    duration: "约 3–6 秒",
    rules: [
      "开局后先盯住中间的信号灯，等它亮起并显示「现在」",
      "信号亮起后，立刻按自己的按键（A 或 L）或点击自己的操作区",
      "信号亮起前抢先按下会直接判负；信号亮起后手更快的人获胜",
    ],
  },
  tap: {
    type: "tap",
    tag: "手速 · SPEED",
    title: "手速风暴",
    description: "倒计时结束后，在 6 秒内尽可能多地敲击。两边实时计数。",
    duration: "6 秒决战",
    rules: [
      "开局有 3 秒倒计时，倒计时结束、显示「开始」后才开始计分",
      "在 6 秒内尽可能多地按自己的按键或连续点击自己的操作区",
      "服务器只计算有效敲击，次数多的人获胜；次数相同则先敲第一下的人胜",
    ],
  },
  precision: {
    type: "precision",
    tag: "时机 · TIMING",
    title: "心跳止点",
    description: "指针同时前进，在靠近金色中心时按停。每人只有一次机会。",
    duration: "约 7 秒",
    rules: [
      "指针会在约 6 秒内从轨道左端移动到右端，双方看到的位置完全同步",
      "在你觉得指针最接近金色中心时，按下自己的按键或点击自己的操作区",
      "每人只有一次锁定机会，停得离中心更近的人获胜；距离相同则先锁定者胜",
    ],
  },
  dice: {
    type: "dice",
    tag: "手气 · LUCK",
    title: "摇色子比大小",
    description: "双方各摇一颗色子，点数大的获胜。平局就重新再摇一轮。",
    duration: "一点定胜负",
    rules: [
      "轮到你时，按自己的按键或点击自己的色子卡片，色子会滚动约 0.8 秒后落定",
      "服务器随机摇出 1–6 点，双方各摇一次，点数大的人获胜",
      "点数相同会自动重摇；超过 9 秒还没摇的人，由系统自动补摇",
    ],
  },
  rps: {
    type: "rps",
    tag: "心理 · DUEL",
    title: "石头剪刀布",
    description: "同时亮出石头、剪刀或布，赢过对方的手势。平局就再猜一次。",
    duration: "三选一对决",
    rules: [
      "从石头、剪刀、布中选一个手势：按 1 / 2 / 3 或点击对应按钮",
      "你的选择会先隐藏，双方都锁定后才同时亮出：石头胜剪刀、剪刀胜布、布胜石头",
      "平局会自动重新出招；超过 10 秒未出招，系统会替未出招的一方随机选择",
    ],
  },
  quiz: {
    type: "quiz",
    tag: "脑力 · BRAIN",
    title: "心算抢答",
    description: "同一道算术题，谁先选出正确答案谁赢；选错会暂时失去这一题的作答机会。",
    duration: "4 选 1 抢答",
    rules: [
      "双方同时看到同一道加减乘法题，从 4 个选项里选出正确答案（按 1–4 或点击）",
      "先选对的人立即赢得本局；选错会失去当前这道题的作答机会",
      "每题最多 9 秒，共 3 题；双方都答错或超时会换下一题，3 题都无人答对则按手气判定",
    ],
  },
  coin: {
    type: "coin",
    tag: "运气 · COIN",
    title: "幸运硬币",
    description: "各自猜正反面，再由服务器抛出硬币。两人猜得不一样时，猜中的一方获胜；猜成一样就重新抛。",
    duration: "猜正反",
    rules: [
      "各自猜硬币会落在正面还是反面：按 1 选正面、按 2 选反面，或点击对应按钮",
      "你的选择会先隐藏，双方都猜好后由服务器抛出硬币并同时揭晓",
      "两人猜得不一样时，猜中的人获胜；两人猜成一样会自动重新抛；超过 10 秒由系统自动补选",
    ],
  },
  memory: {
    type: "memory",
    tag: "记忆 · MEMORY",
    title: "灯光记忆",
    description: "四盏灯按顺序闪烁，记住整段序列后凭记忆复现。按错会从头再来，先完整点亮的人获胜。",
    duration: "约 10 秒",
    rules: [
      "开局后四盏灯会按随机顺序依次闪烁 4–5 步，每盏灯亮起时会伴随不同音调",
      "闪烁结束后，按相同顺序点击灯光（或按数字键 1–4）复现整段序列",
      "按错会从头再来并冻结 0.8 秒；先完整复现的人获胜，12 秒内都没完成则进度更高者胜",
    ],
  },
  odd: {
    type: "odd",
    tag: "眼力 · EAGLE EYE",
    title: "眼力大挑战",
    description: "符号阵里藏着一个不一样的家伙，三局两胜抢先指认。点错会暂时失去这一题的作答机会。",
    duration: "三局两胜",
    rules: [
      "每张图是一个 5×5 符号阵，其中有且只有一个符号和其他的不一样",
      "找到它并抢先点击，每张图先点对的人得 1 分；点错会被冻结，不能再点这一张",
      "三局两胜，先拿到 2 分的人赢下本局；双方都点错或 9 秒无人点对时直接换下一张",
    ],
  },
  blackjack: {
    type: "blackjack",
    tag: "策略 · 21",
    title: "21 点对决",
    description: "各拿两张牌，选择要牌或停牌，让手牌尽量接近 21 点而不爆牌。双方停牌后点数大的人获胜。",
    duration: "约 10 秒",
    rules: [
      "每人先拿两张牌，只看得到自己的手牌和对方的牌数；目标是让点数尽量接近 21 点",
      "轮到你时选择「要牌」（按 H）继续拿一张，或「停牌」（按空格）结束；最多拿到 5 张牌",
      "超过 21 点立即爆牌；双方都停牌或爆牌后同时摊牌，没爆牌且点数大的人获胜；同点按手气判定，12 秒未操作会自动停牌",
    ],
  },
  mole: {
    type: "mole",
    tag: "反应 · WHACK",
    title: "打地鼠",
    description: "地鼠从九个洞口随机冒出，八秒内点中更多地鼠的人获胜。位置和时间由服务器统一生成。",
    duration: "8 秒乱打",
    rules: [
      "开局有约 2 秒倒计时，随后进入 8 秒打地鼠时间，地鼠会随机从 3×3 共 9 个洞口冒出",
      "看准后点击自己屏幕上冒头的洞口，每只地鼠只停留约 0.65 秒，两个人各自计分",
      "同一只地鼠每人都能敲中一次、各得 1 分；时间结束时敲中更多只地鼠的人获胜，同分按手气判定",
    ],
  },
  tictactoe: {
    type: "tictactoe",
    tag: "棋局 · 三连",
    title: "井字棋",
    description: "轮流在九宫格落子，先把自己的三个棋子连成一线就获胜。平局会交换先手再来一盘，最多三盘。",
    duration: "三子连线",
    rules: [
      "双方轮流在 3×3 九宫格落子，随机决定谁先手；轮到你时按 1–9 或点击空格",
      "先把自己的三个棋子连成横、竖或斜线的人获胜",
      "棋盘下满算平局，会交换先手重开一局，最多重开两次；连续三盘平局则按手气判定；10 秒未落子系统自动落子",
    ],
  },
  gomoku: {
    type: "gomoku",
    tag: "棋局 · 五连",
    title: "五子棋",
    description: "黑子先手，轮流在棋盘上落子，先在横、竖或斜线上连成五子的人获胜。",
    duration: "五子连珠",
    rules: [
      "在 11×11 棋盘上轮流落子，随机决定谁执黑先手；轮到你时点击棋盘空位",
      "先在横、竖或斜线任意方向连成连续五子（或更多）的人获胜",
      "落子后不能移动；超过 15 秒未落子，系统会在已有棋子附近自动替你下一手；棋盘下满未分胜负则按手气判定",
    ],
  },
};

const QUESTIONS = [
  { tag: "最近", text: "最近一次，你因为对方而偷偷开心，是什么时候？" },
  { tag: "坦白", text: "有哪一句没说出口的话，你今天想借这个问题讲出来？" },
  { tag: "细节", text: "对方做什么小动作时，会让你觉得“有他在真好”？" },
  { tag: "记忆", text: "想起你们之间最温暖的一件小事，脑海里先出现了什么画面？" },
  { tag: "靠近", text: "如果今晚可以多了解对方一件事，你最想知道什么？" },
  { tag: "在意", text: "你希望对方在情绪低落时，用哪一种方式陪着你？" },
  { tag: "边界", text: "最近有没有一个时刻，你其实想说“不”，却还是答应了？" },
  { tag: "未来", text: "想象一年后的普通周末，你希望你们正在一起做什么？" },
  { tag: "偏爱", text: "哪一件看似普通的小事，会让你明确感觉到自己被偏爱？" },
  { tag: "道歉", text: "你更希望听到一句认真的“对不起”，还是一个立刻改变的行动？" },
  { tag: "猜测", text: "你觉得对方此刻最想被你理解的一点是什么？" },
  { tag: "赞美", text: "对方身上有什么优点，是你觉得很少被别人看见的？" },
  { tag: "陪伴", text: "一个人的时候和两个人的时候，你最近最大的不同是什么？" },
  { tag: "安全感", text: "什么事情发生后，你会更确定这段关系让你安心？" },
  { tag: "小秘密", text: "分享一件对方不知道、但知道了也不会生气的小秘密。" },
  { tag: "脆弱", text: "最近有什么压力，你还没有认真告诉过对方？" },
  { tag: "表达", text: "比起语言、礼物、行动和拥抱，你最习惯用哪种方式说爱？" },
  { tag: "如果", text: "如果今天可以无条件实现对方一个小愿望，你会为对方许什么愿？" },
  { tag: "成长", text: "遇见这段关系以后，你发现自己改变了哪个小地方？" },
  { tag: "此刻", text: "看着对方，用三个词形容你此刻最真实的心情。" },
  { tag: "边界", text: "你希望两个人吵架时，哪条规则无论如何都要遵守？" },
  { tag: "想象", text: "如果今晚就是一部电影的结尾，你希望最后一个镜头是什么？" },
  { tag: "心动", text: "最近哪一刻，你重新觉得对方很有吸引力？" },
  { tag: "愿望", text: "下一次约会，你想和对方去哪里，为什么是那里？" },
  { tag: "初见", text: "还记得第一次见到对方时，你心里冒出的第一个念头是什么？" },
  { tag: "心动", text: "对方最近做过哪件小事，让你突然又心动了一下？" },
  { tag: "吃醋", text: "什么情况下你会偷偷吃醋，却不好意思直接说？" },
  { tag: "和好", text: "吵架之后，对方做什么最能让你快速消气？" },
  { tag: "分歧", text: "你们有分歧时，你更习惯先把道理讲清楚，还是先把情绪接住？" },
  { tag: "沟通", text: "哪一种说话方式最容易让你觉得被对方认真倾听？" },
  { tag: "日常", text: "如果明早醒来多出一个只属于你们的十分钟，你想用来做什么？" },
  { tag: "约会", text: "你心里最理想的一次约会，是热闹好玩，还是安静待在一起？" },
  { tag: "仪式感", text: "哪一个纪念日或小仪式，对你来说比礼物本身更重要？" },
  { tag: "感谢", text: "最近有一件对方可能没放在心上的事，你其实很想说谢谢？" },
  { tag: "温柔", text: "对方什么时候会让你觉得，自己被很温柔地对待了？" },
  { tag: "空间", text: "在亲密关系里，你希望保留多少只属于自己的时间或小天地？" },
  { tag: "承诺", text: "比起“我永远爱你”，你更相信哪一种具体的承诺？" },
  { tag: "未来", text: "想到未来五年，你最希望你们一起完成的一件小事是什么？" },
  { tag: "家庭", text: "对方和你的家人相处时，你最希望看到怎样的画面？" },
  { tag: "安全感", text: "对方做什么或不做什么，会让你觉得这段关系很稳？" },
  { tag: "脆弱", text: "你最近一次觉得撑不住时，最希望对方怎么回应你？" },
  { tag: "小脾气", text: "你觉得自己最需要被包容的小脾气或小习惯是什么？" },
  { tag: "撒娇", text: "在什么时刻，你会特别想对对方撒个娇，或者被对方撒娇？" },
  { tag: "默契", text: "你们之间有什么不用开口就能懂的小暗号或默契？" },
  { tag: "幽默", text: "对方做什么傻傻的小事，会让你忍不住笑出来？" },
  { tag: "兴趣", text: "如果只能带对方入坑一个你的爱好，你会选哪一个？" },
  { tag: "旅行", text: "如果明天就出发来一场短途旅行，你会想和对方去哪里？" },
  { tag: "反差", text: "你觉得对方身上最让你意外的反差是哪一面？" },
  { tag: "成长", text: "这段关系让你慢慢变得更像自己，还是更像另一个人？" },
  { tag: "改变", text: "如果可以为对方改掉一个让你有点难受的小习惯，你会选什么？" },
  { tag: "表达", text: "你最容易被哪一种表达打动：一句认真的话、一个拥抱，还是一个行动？" },
  { tag: "陪伴", text: "你更喜欢一起安安静静做事，还是热热闹闹地聊天？为什么？" },
  { tag: "回忆", text: "翻回你们刚认识的时候，你最想对当时的自己说一句什么？" },
  { tag: "珍惜", text: "有什么东西或时刻，是分开一下之后你才更确定它的珍贵？" },
  { tag: "边界", text: "你希望对方在你忙或情绪不好时，怎样做才算刚好不过界？" },
  { tag: "异地", text: "如果暂时不能见面，哪种方式最能让你觉得对方一直在身边？" },
  { tag: "深夜", text: "夜深了只能给对方发一句话，你会发什么？" },
  { tag: "坦率", text: "你有没有一件一直想让对方知道，却总觉得没找到时机的小事？" },
  { tag: "偏爱", text: "你希望自己在对方心里，和“普通重要的人”有哪一点不一样？" },
  { tag: "一句", text: "用一句话形容你们现在的关系，会是什么？" },
  { tag: "拥抱", text: "如果此刻可以给对方一个拥抱，你想抱多久，或者想说什么？" },
  { tag: "美食", text: "如果亲手给对方做一顿饭，你会想做什么？为什么？" },
  { tag: "礼物", text: "送礼物时，你更看重惊喜、实用，还是独一无二的意义？" },
  { tag: "优点", text: "你最近发现了对方身上的哪一个优点，想当面夸一夸？" },
  { tag: "醋意", text: "你觉得适度吃醋是可爱还是困扰？换成你会怎么表达？" },
  { tag: "习惯", text: "你希望以后两个人慢慢养成什么共同的小习惯？" },
  { tag: "依赖", text: "你会在什么时候放心地依赖对方，而不是什么都自己扛？" },
  { tag: "第一印象", text: "你第一次对对方有好感，是在哪个瞬间？" },
  { tag: "被懂得", text: "哪一刻让你觉得“原来对方真的懂我”？" },
  { tag: "害怕", text: "在感情里，你最害怕的其实是什么？" },
  { tag: "表达爱", text: "你希望对方用怎样的方式表达爱，最容易被你接收到？" },
  { tag: "开心", text: "最近七天里，和对方有关的最开心的一件事是什么？" },
  { tag: "小事", text: "如果对方明天为你做一件不超过一分钟的小事，你希望是什么？" },
  { tag: "时间", text: "如果你们能一起回到过去某一天，你最想回到哪一天？" },
  { tag: "照片", text: "你们之间有没有一张照片或一个画面，让你一直舍不得忘？" },
  { tag: "坦白", text: "有没有一件你一直不好意思承认、但其实很依赖对方的事？" },
  { tag: "倾听", text: "当你想倾诉时，更希望对方先抱抱你、认真听，还是帮你出主意？" },
  { tag: "约定", text: "如果今晚可以约定一件明年也要一起做的事，你会约定什么？" },
  { tag: "做自己", text: "你希望在这段关系里，对方允许你做的最重要的一件“做自己”的事是什么？" },
  { tag: "道谢", text: "最近有没有哪一刻，你其实很感谢对方没有放弃你？" },
];

const ALL_MODES = Object.keys(MODES);

function parseModePool(value) {
  const requested = String(value || "")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter((item) => ALL_MODES.includes(item));
  return requested.length ? [...new Set(requested)] : ALL_MODES;
}

const MODE_POOL = parseModePool(process.env.GAME_MODES);

const RPS_CHOICES = { rock: "石头", scissors: "剪刀", paper: "布" };
const RPS_BEATS = { rock: "scissors", scissors: "paper", paper: "rock" };
const COIN_FACES = { heads: "正面", tails: "反面" };
const MEMORY_SYMBOL_COUNT = 4;
const ODD_PAIRS = [
  { normal: "●", odd: "◉" },
  { normal: "■", odd: "▣" },
  { normal: "▲", odd: "△" },
  { normal: "★", odd: "☆" },
  { normal: "◆", odd: "◇" },
  { normal: "✚", odd: "✛" },
];
const TIC_LINES = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
];
const GOMOKU_DIRECTIONS = [
  [0, 1],
  [1, 0],
  [1, 1],
  [1, -1],
];
const CARD_SUITS = ["♠", "♥", "♣", "♦"];
const CARD_RANKS = [
  "A",
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  "10",
  "J",
  "Q",
  "K",
];

const STATIC_FILES = new Map([
  ["/", { file: "index.html", type: "text/html; charset=utf-8" }],
  ["/index.html", { file: "index.html", type: "text/html; charset=utf-8" }],
  ["/styles.css", { file: "styles.css", type: "text/css; charset=utf-8" }],
  ["/app.js", { file: "app.js", type: "text/javascript; charset=utf-8" }],
  ["/favicon.svg", { file: "favicon.svg", type: "image/svg+xml" }],
]);

const SECURITY_HEADERS = {
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' ws: wss:; media-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), geolocation=(), microphone=(self)",
};

function randomItem(items) {
  return items[crypto.randomInt(items.length)];
}

function parseChoice(value) {
  if (typeof value === "number") {
    return Number.isInteger(value) ? value : Number.NaN;
  }
  if (typeof value === "string" && /^\d+$/.test(value)) {
    return Number(value);
  }
  return Number.NaN;
}

function sanitizeName(value, fallback = "神秘玩家") {
  const name = String(value || "")
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, 8);
  return name || fallback;
}

function sanitizeCode(value) {
  return String(value || "")
    .replace(/\D/g, "")
    .slice(0, 6);
}

function send(socket, message) {
  if (socket?.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(message));
  }
}

function sendError(socket, message) {
  send(socket, { type: "error", message });
}

function makePlayer(name) {
  return {
    token: crypto.randomBytes(18).toString("hex"),
    name: sanitizeName(name),
    score: 0,
    connected: false,
    voice: false,
    socket: null,
  };
}

function publicPlayer(player) {
  if (!player) {
    return null;
  }
  return {
    name: player.name,
    score: player.score,
    connected: player.connected,
    voice: player.voice,
  };
}

function publicRoom(room, slot) {
  return {
    type: "room_state",
    code: room.code,
    host: room.host,
    round: room.round,
    status: room.phase,
    you: slot,
    sessionToken: room.players[slot]?.token,
    players: {
      a: publicPlayer(room.players.a),
      b: publicPlayer(room.players.b),
    },
  };
}

function sendRoomState(room) {
  for (const slot of ["a", "b"]) {
    const player = room.players[slot];
    if (player?.socket) {
      send(player.socket, publicRoom(room, slot));
    }
  }
}

function broadcast(room, message, exceptSocket = null) {
  for (const player of Object.values(room.players)) {
    if (player?.socket && player.socket !== exceptSocket) {
      send(player.socket, message);
    }
  }
}

function broadcastVoicePresence(room) {
  broadcast(room, {
    type: "voice_presence",
    voice: {
      a: Boolean(room.players.a?.voice),
      b: Boolean(room.players.b?.voice),
    },
  });
}

function clearRoomTimers(room) {
  for (const timer of room.timers) {
    clearTimeout(timer);
  }
  room.timers.clear();
  room.modeTimer = null;
}

function scheduleRoom(room, callback, delay) {
  const timer = setTimeout(() => {
    room.timers.delete(timer);
    callback();
  }, delay);
  room.timers.add(timer);
  return timer;
}

function clearModeTimer(room) {
  if (room.modeTimer) {
    clearTimeout(room.modeTimer);
    room.timers.delete(room.modeTimer);
    room.modeTimer = null;
  }
}

function createRoomCode() {
  let code;
  do {
    code = String(crypto.randomInt(100000, 1000000));
  } while (rooms.has(code));
  return code;
}

function getClientRoom(socket) {
  const meta = clientMeta.get(socket);
  const room = meta ? rooms.get(meta.code) : null;
  return room && meta ? { room, ...meta } : null;
}

function attachPlayer(room, slot, socket) {
  const player = room.players[slot];
  if (!player) {
    return false;
  }

  if (player.socket && player.socket !== socket) {
    clientMeta.delete(player.socket);
    try {
      player.socket.close(4001, "Reconnected from another window");
    } catch {
      // A stale socket should not prevent the player from reconnecting.
    }
  }

  player.socket = socket;
  player.connected = true;
  room.emptySince = null;
  clientMeta.set(socket, { code: room.code, slot });
  return true;
}

function findRoomByToken(code, token) {
  const room = rooms.get(sanitizeCode(code));
  if (!room || !token) {
    return null;
  }
  for (const slot of ["a", "b"]) {
    if (room.players[slot]?.token === token) {
      return { room, slot };
    }
  }
  return null;
}

function serializeGame(room) {
  const game = room.game;
  if (!game) {
    return null;
  }

  if (game.type === "reaction") {
    return {
      type: game.type,
      signalAt: game.signalAt,
      live: game.live,
    };
  }
  if (game.type === "tap") {
    return {
      type: game.type,
      startAt: game.startAt,
      endAt: game.endAt,
      live: game.live,
      counts: game.counts,
    };
  }
  if (game.type === "dice") {
    return {
      type: game.type,
      rolls: game.rolls,
      rolling: game.rolling,
      resolving: game.resolving,
      tieRounds: game.tieRounds,
    };
  }
  if (game.type === "rps") {
    return {
      type: game.type,
      locked: { a: Boolean(game.picks.a), b: Boolean(game.picks.b) },
      // Choices stay hidden until both players have committed.
      picks: game.resolving ? { ...game.picks } : { a: null, b: null },
      resolving: game.resolving,
      tieRounds: game.tieRounds,
    };
  }
  if (game.type === "quiz") {
    return {
      type: game.type,
      index: game.index,
      maxQuestions: game.maxQuestions,
      prompt: game.prompt,
      options: game.options,
      locked: game.locked,
      resolved: game.resolved,
      resolving: game.resolving,
      // Never reveal the correct option while players are still answering.
      correctIndex:
        game.resolved || game.resolving ? game.answer : null,
    };
  }
  if (game.type === "coin") {
    return {
      type: game.type,
      locked: { a: Boolean(game.picks.a), b: Boolean(game.picks.b) },
      picks: game.resolving ? { ...game.picks } : { a: null, b: null },
      face: game.face,
      resolving: game.resolving,
      tieRounds: game.tieRounds,
    };
  }
  if (game.type === "memory") {
    return {
      type: game.type,
      length: game.sequence.length,
      inputOpen: game.inputOpen,
      progress: game.progress,
    };
  }
  if (game.type === "odd") {
    return {
      type: game.type,
      boardIndex: game.boardIndex,
      maxBoards: game.maxBoards,
      cells: game.cells,
      boardWins: game.boardWins,
      locked: game.locked,
      resolving: game.resolving,
      revealedIndex: game.resolving ? game.oddIndex : null,
    };
  }
  if (game.type === "blackjack") {
    // Hands are private; personalized state is sent by sendBlackjackState.
    return {
      type: game.type,
      started: game.started,
      revealed: game.revealed,
    };
  }
  if (game.type === "mole") {
    return {
      type: game.type,
      startAt: game.startAt,
      endAt: game.endAt,
      live: game.live,
      hits: game.hits,
      active: game.active,
    };
  }
  if (game.type === "tictactoe") {
    return {
      type: game.type,
      size: 3,
      board: game.board,
      turn: game.turn,
      marks: game.marks,
      firstPlayer: game.firstPlayer,
      subRound: game.subRound,
      draws: game.draws,
      resolving: game.resolving,
      winner: game.winner,
      winningLine: game.winningLine,
      draw: game.draw,
    };
  }
  if (game.type === "gomoku") {
    return {
      type: game.type,
      size: game.size,
      board: game.board,
      turn: game.turn,
      marks: game.marks,
      firstPlayer: game.firstPlayer,
      moves: game.moves,
      resolving: game.resolving,
      winner: game.winner,
      winningLine: game.winningLine,
    };
  }
  return {
    type: game.type,
    startAt: game.startAt,
    endAt: game.endAt,
    target: game.target,
    locks: {
      a: game.locks.a === null ? null : Math.round(game.locks.a * 10) / 10,
      b: game.locks.b === null ? null : Math.round(game.locks.b * 10) / 10,
    },
  };
}

function roundStartPayload(room) {
  return {
    type: "round_start",
    round: room.round,
    mode: MODES[room.game.type],
    game: serializeGame(room),
    serverTime: Date.now(),
    scores: {
      a: room.players.a?.score || 0,
      b: room.players.b?.score || 0,
    },
  };
}

function sendCurrentState(room, socket) {
  sendRoomState(room);

  if (room.phase === "ready") {
    send(socket, readyPayload(room));
  } else if (
    (room.phase === "playing" || room.phase === "settling") &&
    room.game
  ) {
    send(socket, {
      ...roundStartPayload(room),
      type: "sync_state",
    });
    if (
      room.phase === "playing" &&
      room.game.type === "blackjack" &&
      room.game.started
    ) {
      const slot = room.players.a?.socket === socket ? "a" : "b";
      sendBlackjackState(room, slot, socket);
    }
  } else if (room.phase === "result" && room.lastResult) {
    send(socket, {
      type: "game_end",
      ...room.lastResult,
      serverTime: Date.now(),
    });
  } else if (room.question) {
    send(socket, {
      type: "question",
      ...room.question,
      scores: {
        a: room.players.a?.score || 0,
        b: room.players.b?.score || 0,
      },
    });
    if (room.phase === "answer_submitted") {
      send(socket, {
        type: "answer_submitted",
        round: room.round,
        loser: room.question.loser,
        winner: room.question.winner,
        answer: room.question.answer,
        rejections: room.question.rejections || 0,
        canReject: (room.question.rejections || 0) < 1,
      });
    }
  }
}

function pickMode(room) {
  const history = Array.isArray(room.modeHistory) ? room.modeHistory : [];
  const avoidCount = Math.min(
    history.length,
    Math.max(0, MODE_POOL.length - 1),
    4,
  );
  const excluded = new Set(history.slice(-avoidCount));
  const choices = MODE_POOL.filter((type) => !excluded.has(type));
  return randomItem(choices.length ? choices : MODE_POOL);
}

function readyPayload(room) {
  return {
    type: "ready_state",
    round: room.round,
    ready: { ...room.ready },
    mode: room.nextMode ? MODES[room.nextMode] : null,
    serverTime: Date.now(),
  };
}

function enterReadyPhase(room) {
  clearRoomTimers(room);
  room.phase = "ready";
  room.ready = { a: false, b: false };
  room.readyScheduled = false;
  room.game = null;
  room.question = null;
  room.lastResult = null;
  room.pendingResult = null;
  room.nextMode = pickMode(room);
  broadcast(room, readyPayload(room));
  sendRoomState(room);
}

function markPlayerReady(room, slot) {
  if (room.phase !== "ready" || !room.ready || room.ready[slot]) {
    return;
  }
  room.ready[slot] = true;
  broadcast(room, readyPayload(room));
  if (room.ready.a && room.ready.b && !room.readyScheduled) {
    room.readyScheduled = true;
    scheduleRoom(
      room,
      () => {
        if (room.phase !== "ready" || !room.ready?.a || !room.ready?.b) {
          return;
        }
        room.readyScheduled = false;
        if (!startRound(room)) {
          room.ready = { a: false, b: false };
          broadcast(room, readyPayload(room));
          sendRoomState(room);
        }
      },
      900,
    );
  }
}

function startRound(room) {
  if (!room.players.a || !room.players.b) {
    return false;
  }
  if (!room.players.a.connected || !room.players.b.connected) {
    return false;
  }

  clearRoomTimers(room);
  room.phase = "playing";
  room.lastResult = null;
  room.question = null;
  room.pendingResult = null;
  room.readyScheduled = false;

  const type =
    room.nextMode && MODE_POOL.includes(room.nextMode)
      ? room.nextMode
      : pickMode(room);
  room.nextMode = null;
  if (!Array.isArray(room.modeHistory)) {
    room.modeHistory = [];
  }
  room.modeHistory.push(type);
  if (room.modeHistory.length > 12) {
    room.modeHistory.shift();
  }
  const now = Date.now();

  if (type === "reaction") {
    room.game = {
      type,
      signalAt: now + 1600 + crypto.randomInt(2300),
      live: false,
    };
  } else if (type === "tap") {
    room.game = {
      type,
      startAt: now + 3000,
      endAt: now + 9000,
      live: false,
      counts: { a: 0, b: 0 },
      firstTapAt: { a: null, b: null },
      lastTapAt: { a: 0, b: 0 },
    };
  } else if (type === "precision") {
    room.game = {
      type,
      startAt: now + 700,
      endAt: now + 6800,
      target: 28 + crypto.randomInt(48),
      locks: { a: null, b: null },
      lockTimes: { a: null, b: null },
    };
  } else if (type === "dice") {
    room.game = {
      type,
      rolls: { a: null, b: null },
      rolling: { a: false, b: false },
      pending: { a: null, b: null },
      resolving: false,
      tieRounds: 0,
    };
  } else if (type === "rps") {
    room.game = {
      type,
      picks: { a: null, b: null },
      resolving: false,
      tieRounds: 0,
    };
  } else if (type === "quiz") {
    room.game = {
      type,
      index: 0,
      maxQuestions: 3,
      prompt: "",
      options: [],
      answer: -1,
      locked: { a: false, b: false },
      resolved: false,
      resolving: false,
    };
  } else if (type === "coin") {
    room.game = {
      type,
      picks: { a: null, b: null },
      face: null,
      resolving: false,
      tieRounds: 0,
    };
  } else if (type === "memory") {
    const length = 4 + crypto.randomInt(2);
    room.game = {
      type,
      sequence: Array.from({ length }, () => crypto.randomInt(4)),
      length,
      inputOpen: false,
      progress: { a: 0, b: 0 },
      lockUntil: { a: 0, b: 0 },
      lastInputAt: { a: 0, b: 0 },
    };
  } else if (type === "odd") {
    room.game = {
      type,
      boardIndex: 0,
      maxBoards: 3,
      cells: Array(25).fill(""),
      normal: "",
      odd: "",
      oddIndex: -1,
      boardWins: { a: 0, b: 0 },
      locked: { a: false, b: false },
      resolving: false,
    };
  } else if (type === "blackjack") {
    room.game = {
      type,
      deck: createShuffledDeck(),
      hands: { a: [], b: [] },
      stand: { a: false, b: false },
      bust: { a: false, b: false },
      started: false,
      revealed: false,
      resolving: false,
    };
  } else if (type === "mole") {
    room.game = {
      type,
      startAt: now + 2300,
      endAt: now + 10300,
      live: false,
      hits: { a: 0, b: 0 },
      active: null,
      claims: { a: false, b: false },
      nextId: 1,
      lastTapAt: { a: 0, b: 0 },
    };
  } else if (type === "tictactoe") {
    const firstPlayer = randomItem(["a", "b"]);
    room.game = {
      type,
      board: Array(9).fill(null),
      turn: firstPlayer,
      firstPlayer,
      marks: { a: "X", b: "O" },
      subRound: 1,
      draws: 0,
      resolving: false,
      winner: null,
      winningLine: null,
      draw: false,
    };
  } else {
    const firstPlayer = randomItem(["a", "b"]);
    room.game = {
      type: "gomoku",
      size: 11,
      board: Array(121).fill(null),
      turn: firstPlayer,
      firstPlayer,
      marks: { a: "黑", b: "白" },
      moves: 0,
      resolving: false,
      winner: null,
      winningLine: null,
    };
  }

  sendRoomState(room);
  broadcast(room, roundStartPayload(room));

  if (type === "reaction") {
    scheduleRoom(
      room,
      () => {
        if (room.phase !== "playing" || room.game?.type !== "reaction") {
          return;
        }
        room.game.live = true;
        broadcast(room, { type: "reaction_signal", at: Date.now() });
      },
      Math.max(0, room.game.signalAt - now),
    );
  } else if (type === "tap") {
    scheduleRoom(
      room,
      () => {
        if (room.phase !== "playing" || room.game?.type !== "tap") {
          return;
        }
        room.game.live = true;
        broadcast(room, { type: "tap_live", at: Date.now() });
        scheduleRoom(room, () => finishTap(room), 6000);
      },
      3000,
    );
  } else if (type === "precision") {
    scheduleRoom(
      room,
      () => finishPrecision(room),
      Math.max(0, room.game.endAt - now),
    );
  } else if (type === "dice") {
    armDiceTimeout(room);
  } else if (type === "rps") {
    armRpsTimeout(room);
  } else if (type === "quiz") {
    scheduleRoom(room, () => beginQuizQuestion(room), 700);
  } else if (type === "coin") {
    armCoinTimeout(room);
  } else if (type === "memory") {
    scheduleRoom(room, () => beginMemoryRound(room), 900);
  } else if (type === "odd") {
    scheduleRoom(room, () => beginOddBoard(room), 750);
  } else if (type === "blackjack") {
    scheduleRoom(room, () => dealBlackjack(room), 700);
  } else if (type === "mole") {
    scheduleRoom(
      room,
      () => beginMoleRound(room),
      Math.max(0, room.game.startAt - now),
    );
  } else if (type === "tictactoe") {
    armTicTimeout(room);
  } else if (type === "gomoku") {
    armGomokuTimeout(room);
  }

  return true;
}

function finishRound(room, winner, detail, settleDelay = 0) {
  if (
    room.phase === "settling" ||
    room.phase !== "playing" ||
    !room.players[winner]
  ) {
    return;
  }

  if (settleDelay > 0) {
    clearRoomTimers(room);
    room.phase = "settling";
    room.pendingResult = { winner, detail };
    broadcast(room, {
      type: "round_settling",
      round: room.round,
      duration: settleDelay,
      at: Date.now(),
    });
    scheduleRoom(
      room,
      () => finalizeRound(room, winner, detail),
      settleDelay,
    );
    return;
  }
  finalizeRound(room, winner, detail);
}

function finalizeRound(room, winner, detail) {
  if (!room.players[winner]) {
    return;
  }
  if (room.phase !== "playing" && room.phase !== "settling") {
    return;
  }

  clearRoomTimers(room);
  room.phase = "result";
  room.pendingResult = null;
  room.players[winner].score += 1;
  room.lastResult = {
    round: room.round,
    winner,
    detail,
    scores: {
      a: room.players.a?.score || 0,
      b: room.players.b?.score || 0,
    },
  };

  broadcast(room, {
    type: "game_end",
    ...room.lastResult,
  });
  sendRoomState(room);

  scheduleRoom(room, () => showQuestion(room), 2300);
}

function finishTap(room) {
  if (room.phase !== "playing" || room.game?.type !== "tap") {
    return;
  }
  const counts = room.game.counts;
  let winner;
  let detail;

  if (counts.a > counts.b) {
    winner = "a";
    detail = `${counts.a} : ${counts.b}，手速更快。`;
  } else if (counts.b > counts.a) {
    winner = "b";
    detail = `${counts.a} : ${counts.b}，节奏坚持到了最后。`;
  } else {
    const firstA = room.game.firstTapAt.a ?? Number.POSITIVE_INFINITY;
    const firstB = room.game.firstTapAt.b ?? Number.POSITIVE_INFINITY;
    if (firstA === firstB) {
      winner = randomItem(["a", "b"]);
      detail = `同为 ${counts.a} 下，最后一拍才分出胜负。`;
    } else {
      winner = firstA < firstB ? "a" : "b";
      detail = `同为 ${counts.a} 下，先进入节奏的人拿到加时判定。`;
    }
  }

  finishRound(room, winner, detail, 1800);
}

function finishPrecision(room) {
  if (room.phase !== "playing" || room.game?.type !== "precision") {
    return;
  }
  const { target, locks, lockTimes } = room.game;
  const distanceA =
    locks.a === null ? Number.POSITIVE_INFINITY : Math.abs(locks.a - target);
  const distanceB =
    locks.b === null ? Number.POSITIVE_INFINITY : Math.abs(locks.b - target);
  let winner;
  let detail;

  if (distanceA < distanceB) {
    winner = "a";
    detail = `停在 ${Math.round(locks.a)}，离中心更近。`;
  } else if (distanceB < distanceA) {
    winner = "b";
    detail = `停在 ${Math.round(locks.b)}，离中心更近。`;
  } else if (distanceA !== Number.POSITIVE_INFINITY) {
    const timeA = lockTimes.a ?? Number.POSITIVE_INFINITY;
    const timeB = lockTimes.b ?? Number.POSITIVE_INFINITY;
    winner = timeA <= timeB ? "a" : "b";
    detail = "两人的距离相同，先锁定的人拿下判定。";
  } else {
    winner = randomItem(["a", "b"]);
    detail = "指针跑到终点，两次都没出手；最后一拍随机判定。";
  }

  finishRound(room, winner, detail, 1800);
}

function armDiceTimeout(room) {
  clearModeTimer(room);
  room.modeTimer = scheduleRoom(
    room,
    () => {
      room.modeTimer = null;
      const game = room.game;
      if (
        room.phase !== "playing" ||
        game?.type !== "dice" ||
        game.resolving
      ) {
        return;
      }
      for (const slot of ["a", "b"]) {
        if (game.rolls[slot] === null && !game.rolling[slot]) {
          startDiceRoll(room, slot, true);
        }
      }
    },
    9000,
  );
}

function startDiceRoll(room, slot, auto = false) {
  const game = room.game;
  if (
    room.phase !== "playing" ||
    game?.type !== "dice" ||
    game.resolving ||
    game.rolls[slot] !== null ||
    game.rolling[slot]
  ) {
    return;
  }
  game.rolling[slot] = true;
  game.pending[slot] = crypto.randomInt(1, 7);
  broadcast(room, {
    type: "dice_rolling",
    player: slot,
    auto: Boolean(auto),
    at: Date.now(),
  });
  const activeGame = game;
  scheduleRoom(
    room,
    () => {
      if (
        room.phase !== "playing" ||
        room.game?.type !== "dice" ||
        room.game !== activeGame
      ) {
        return;
      }
      game.rolling[slot] = false;
      game.rolls[slot] = game.pending[slot];
      game.pending[slot] = null;
      broadcast(room, {
        type: "dice_rolled",
        player: slot,
        value: game.rolls[slot],
        rolls: { ...game.rolls },
        auto: Boolean(auto),
      });
      resolveDice(room);
    },
    760,
  );
}

function resolveDice(room) {
  const game = room.game;
  if (
    room.phase !== "playing" ||
    game?.type !== "dice" ||
    game.resolving ||
    game.rolling.a ||
    game.rolling.b ||
    game.rolls.a === null ||
    game.rolls.b === null
  ) {
    return;
  }
  clearModeTimer(room);
  if (game.rolls.a === game.rolls.b) {
    game.resolving = true;
    broadcast(room, {
      type: "dice_tie",
      rolls: game.rolls,
      tieRounds: game.tieRounds,
      at: Date.now(),
    });
    room.modeTimer = scheduleRoom(
      room,
      () => {
        room.modeTimer = null;
        if (room.phase !== "playing" || room.game?.type !== "dice") {
          return;
        }
        game.rolls = { a: null, b: null };
        game.rolling = { a: false, b: false };
        game.pending = { a: null, b: null };
        game.resolving = false;
        game.tieRounds += 1;
        broadcast(room, {
          type: "dice_reset",
          tieRounds: game.tieRounds,
          at: Date.now(),
        });
        armDiceTimeout(room);
      },
      1800,
    );
    return;
  }
  const winner = game.rolls.a > game.rolls.b ? "a" : "b";
  finishRound(
    room,
    winner,
    `色子 ${game.rolls.a} : ${game.rolls.b}，${room.players[winner].name} 点数更大。`,
    2000,
  );
}

function armRpsTimeout(room) {
  clearModeTimer(room);
  room.modeTimer = scheduleRoom(
    room,
    () => {
      room.modeTimer = null;
      const game = room.game;
      if (
        room.phase !== "playing" ||
        game?.type !== "rps" ||
        game.resolving
      ) {
        return;
      }
      const options = Object.keys(RPS_CHOICES);
      let autoPicked = false;
      for (const slot of ["a", "b"]) {
        if (game.picks[slot] === null) {
          game.picks[slot] = randomItem(options);
          autoPicked = true;
        }
      }
      if (autoPicked) {
        broadcast(room, {
          type: "rps_locked",
          locked: { a: Boolean(game.picks.a), b: Boolean(game.picks.b) },
          auto: true,
        });
        resolveRps(room);
      }
    },
    10000,
  );
}

function resolveRps(room) {
  const game = room.game;
  if (
    room.phase !== "playing" ||
    game?.type !== "rps" ||
    game.resolving ||
    !game.picks.a ||
    !game.picks.b
  ) {
    return;
  }
  clearModeTimer(room);
  game.resolving = true;
  const choices = { ...game.picks };
  if (choices.a === choices.b) {
    broadcast(room, {
      type: "rps_result",
      choices,
      winner: null,
      tie: true,
      tieRounds: game.tieRounds,
      at: Date.now(),
    });
    room.modeTimer = scheduleRoom(
      room,
      () => {
        room.modeTimer = null;
        if (room.phase !== "playing" || room.game?.type !== "rps") {
          return;
        }
        game.picks = { a: null, b: null };
        game.resolving = false;
        game.tieRounds += 1;
        broadcast(room, {
          type: "rps_reset",
          tieRounds: game.tieRounds,
          at: Date.now(),
        });
        armRpsTimeout(room);
      },
      1900,
    );
    return;
  }
  const winner = RPS_BEATS[choices.a] === choices.b ? "a" : "b";
  const detail = `${RPS_CHOICES[choices.a]} 对 ${RPS_CHOICES[choices.b]}，${room.players[winner].name} 赢下这一手。`;
  broadcast(room, {
    type: "rps_result",
    choices,
    winner,
    tie: false,
    tieRounds: game.tieRounds,
    at: Date.now(),
  });
  room.modeTimer = scheduleRoom(
    room,
    () => {
      room.modeTimer = null;
      finishRound(room, winner, detail);
    },
    1600,
  );
}

function armCoinTimeout(room) {
  clearModeTimer(room);
  room.modeTimer = scheduleRoom(
    room,
    () => {
      room.modeTimer = null;
      const game = room.game;
      if (
        room.phase !== "playing" ||
        game?.type !== "coin" ||
        game.resolving
      ) {
        return;
      }
      const options = Object.keys(COIN_FACES);
      let autoPicked = false;
      for (const slot of ["a", "b"]) {
        if (game.picks[slot] === null) {
          game.picks[slot] = randomItem(options);
          autoPicked = true;
        }
      }
      if (autoPicked) {
        broadcast(room, {
          type: "coin_locked",
          locked: { a: Boolean(game.picks.a), b: Boolean(game.picks.b) },
          auto: true,
        });
        resolveCoin(room);
      }
    },
    10000,
  );
}

function resolveCoin(room) {
  const game = room.game;
  if (
    room.phase !== "playing" ||
    game?.type !== "coin" ||
    game.resolving ||
    !game.picks.a ||
    !game.picks.b
  ) {
    return;
  }
  clearModeTimer(room);
  game.resolving = true;
  const picks = { ...game.picks };
  const face = randomItem(Object.keys(COIN_FACES));
  game.face = face;
  const correctA = picks.a === face;
  const correctB = picks.b === face;
  if (correctA === correctB) {
    broadcast(room, {
      type: "coin_result",
      picks,
      face,
      winner: null,
      tie: true,
      tieRounds: game.tieRounds,
      at: Date.now(),
    });
    room.modeTimer = scheduleRoom(
      room,
      () => {
        room.modeTimer = null;
        if (room.phase !== "playing" || room.game?.type !== "coin") {
          return;
        }
        game.picks = { a: null, b: null };
        game.face = null;
        game.resolving = false;
        game.tieRounds += 1;
        broadcast(room, {
          type: "coin_reset",
          tieRounds: game.tieRounds,
          at: Date.now(),
        });
        armCoinTimeout(room);
      },
      2300,
    );
    return;
  }
  const winner = correctA ? "a" : "b";
  const detail = `硬币落在「${COIN_FACES[face]}」，${room.players[winner].name} 猜中了。`;
  broadcast(room, {
    type: "coin_result",
    picks,
    face,
    winner,
    tie: false,
    tieRounds: game.tieRounds,
    at: Date.now(),
  });
  room.modeTimer = scheduleRoom(
    room,
    () => {
      room.modeTimer = null;
      finishRound(room, winner, detail);
    },
    2000,
  );
}

function shuffled(items) {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = crypto.randomInt(index + 1);
    [copy[index], copy[swap]] = [copy[swap], copy[index]];
  }
  return copy;
}

function createQuizQuestion() {
  const operator = randomItem(["+", "+", "−", "−", "×"]);
  let left;
  let right;
  let result;
  if (operator === "+") {
    left = 12 + crypto.randomInt(78);
    right = 11 + crypto.randomInt(78);
    result = left + right;
  } else if (operator === "−") {
    left = 35 + crypto.randomInt(61);
    right = 11 + crypto.randomInt(left - 20);
    result = left - right;
  } else {
    left = 3 + crypto.randomInt(8);
    right = 3 + crypto.randomInt(8);
    result = left * right;
  }

  const values = new Set([result]);
  while (values.size < 4) {
    const distance = crypto.randomInt(1, 13) * (crypto.randomInt(2) ? 1 : -1);
    const candidate = result + distance;
    if (candidate >= 0) {
      values.add(candidate);
    }
  }
  const options = shuffled([...values]);
  return {
    prompt: `${left} ${operator} ${right}`,
    options,
    answer: options.indexOf(result),
  };
}

function revealQuiz(room, extra) {
  const game = room.game;
  clearModeTimer(room);
  game.resolving = true;
  broadcast(room, {
    type: "quiz_result",
    index: game.index,
    correctIndex: game.answer,
    correctValue: game.options[game.answer],
    locked: { ...game.locked },
    ...extra,
  });
}

function finishQuizExhausted(room) {
  if (room.phase !== "playing" || room.game?.type !== "quiz") {
    return;
  }
  const winner = randomItem(["a", "b"]);
  finishRound(
    room,
    winner,
    `三道题都没人答对，${room.players[winner].name} 被幸运女神选中。`,
    1600,
  );
}

function beginQuizQuestion(room) {
  const game = room.game;
  if (room.phase !== "playing" || game?.type !== "quiz") {
    return;
  }
  room.modeTimer = null;
  if (game.index >= game.maxQuestions) {
    finishQuizExhausted(room);
    return;
  }
  game.index += 1;
  const question = createQuizQuestion();
  game.prompt = question.prompt;
  game.options = question.options;
  game.answer = question.answer;
  game.locked = { a: false, b: false };
  game.resolved = false;
  game.resolving = false;
  broadcast(room, {
    type: "quiz_question",
    index: game.index,
    maxQuestions: game.maxQuestions,
    prompt: game.prompt,
    options: game.options,
    at: Date.now(),
  });
  room.modeTimer = scheduleRoom(
    room,
    () => {
      room.modeTimer = null;
      if (
        room.phase !== "playing" ||
        game.type !== "quiz" ||
        game.resolved ||
        game.resolving
      ) {
        return;
      }
      revealQuiz(room, { winner: null, timeout: true });
      room.modeTimer = scheduleRoom(
        room,
        () => {
          room.modeTimer = null;
          beginQuizQuestion(room);
        },
        1800,
      );
    },
    9000,
  );
}

function pickQuestion(room) {
  const history = Array.isArray(room.questionHistory)
    ? room.questionHistory
    : [];
  const avoidCount = Math.min(
    history.length,
    Math.max(0, QUESTIONS.length - 1),
    6,
  );
  const excluded = new Set(history.slice(-avoidCount));
  let choices = QUESTIONS.filter((question) => !excluded.has(question.text));
  if (!choices.length) {
    choices = QUESTIONS;
  }
  return randomItem(choices);
}

function beginMemoryRound(room) {
  const game = room.game;
  if (room.phase !== "playing" || game?.type !== "memory") {
    return;
  }
  const stepMs = 430;
  const gapMs = 170;
  const startDelay = 220;
  game.inputOpen = false;
  game.sequence.forEach((symbol, index) => {
    const onAt = startDelay + index * (stepMs + gapMs);
    scheduleRoom(
      room,
      () => {
        if (
          room.phase !== "playing" ||
          room.game?.type !== "memory" ||
          room.game !== game
        ) {
          return;
        }
        broadcast(room, {
          type: "memory_flash",
          index,
          symbol,
          on: true,
          at: Date.now(),
        });
      },
      onAt,
    );
    scheduleRoom(
      room,
      () => {
        if (
          room.phase !== "playing" ||
          room.game?.type !== "memory" ||
          room.game !== game
        ) {
          return;
        }
        broadcast(room, {
          type: "memory_flash",
          index,
          symbol,
          on: false,
          at: Date.now(),
        });
      },
      onAt + stepMs,
    );
  });
  const openAt = startDelay + game.sequence.length * (stepMs + gapMs) + 140;
  scheduleRoom(
    room,
    () => {
      if (room.phase !== "playing" || room.game?.type !== "memory") {
        return;
      }
      game.inputOpen = true;
      broadcast(room, {
        type: "memory_input",
        length: game.sequence.length,
        at: Date.now(),
      });
      clearModeTimer(room);
      room.modeTimer = scheduleRoom(
        room,
        () => finishMemoryTimeout(room),
        12000,
      );
    },
    openAt,
  );
}

function handleMemoryInput(room, slot, choice) {
  const game = room.game;
  if (
    !game.inputOpen ||
    !Number.isInteger(choice) ||
    choice < 0 ||
    choice >= MEMORY_SYMBOL_COUNT
  ) {
    return;
  }
  const now = Date.now();
  if (now < (game.lockUntil[slot] || 0)) {
    return;
  }
  if (now - (game.lastInputAt[slot] || 0) < 120) {
    return;
  }
  game.lastInputAt[slot] = now;
  const expected = game.sequence[game.progress[slot]];
  if (choice === expected) {
    game.progress[slot] += 1;
    broadcast(room, {
      type: "memory_progress",
      player: slot,
      progress: { ...game.progress },
      at: now,
    });
    if (game.progress[slot] >= game.sequence.length) {
      finishRound(
        room,
        slot,
        `${room.players[slot].name} 完整复现了 ${game.sequence.length} 盏灯的序列。`,
        1800,
      );
    }
    return;
  }
  game.progress[slot] = 0;
  game.lockUntil[slot] = now + 800;
  broadcast(room, {
    type: "memory_wrong",
    player: slot,
    progress: { ...game.progress },
    resumeAt: game.lockUntil[slot],
    at: now,
  });
}

function finishMemoryTimeout(room) {
  const game = room.game;
  if (
    room.phase !== "playing" ||
    game?.type !== "memory" ||
    !game.inputOpen
  ) {
    return;
  }
  const a = game.progress.a;
  const b = game.progress.b;
  if (a > b) {
    finishRound(
      room,
      "a",
      `时间到，${room.players.a.name} 记住了更长的序列（${a} : ${b}）。`,
      1400,
    );
  } else if (b > a) {
    finishRound(
      room,
      "b",
      `时间到，${room.players.b.name} 记住了更长的序列（${b} : ${a}）。`,
      1400,
    );
  } else {
    const winner = randomItem(["a", "b"]);
    finishRound(
      room,
      winner,
      `时间到，两人都记住了 ${a} 步，按手气判定。`,
      1400,
    );
  }
}

function beginOddBoard(room) {
  const game = room.game;
  if (room.phase !== "playing" || game?.type !== "odd") {
    return;
  }
  room.modeTimer = null;
  if (game.boardIndex >= game.maxBoards) {
    const { a, b } = game.boardWins;
    if (a > b) {
      finishRound(
        room,
        "a",
        `三张图里 ${room.players.a.name} 指认了更多异类（${a} : ${b}）。`,
      );
    } else if (b > a) {
      finishRound(
        room,
        "b",
        `三张图里 ${room.players.b.name} 指认了更多异类（${b} : ${a}）。`,
      );
    } else {
      const winner = randomItem(["a", "b"]);
      finishRound(room, winner, "三张图都没能分出高下，按手气判定。");
    }
    return;
  }
  game.boardIndex += 1;
  const pair = randomItem(ODD_PAIRS);
  const oddIndex = crypto.randomInt(25);
  const cells = Array(25).fill(pair.normal);
  cells[oddIndex] = pair.odd;
  game.normal = pair.normal;
  game.odd = pair.odd;
  game.oddIndex = oddIndex;
  game.cells = cells;
  game.locked = { a: false, b: false };
  game.resolving = false;
  broadcast(room, {
    type: "odd_board",
    boardIndex: game.boardIndex,
    maxBoards: game.maxBoards,
    cells: game.cells,
    boardWins: { ...game.boardWins },
    at: Date.now(),
  });
  clearModeTimer(room);
  room.modeTimer = scheduleRoom(
    room,
    () => resolveOddBoard(room, null),
    9000,
  );
}

function resolveOddBoard(room, winner) {
  const game = room.game;
  if (
    room.phase !== "playing" ||
    game?.type !== "odd" ||
    game.resolving
  ) {
    return;
  }
  clearModeTimer(room);
  game.resolving = true;
  if (winner) {
    game.boardWins[winner] += 1;
  }
  const wins = { ...game.boardWins };
  broadcast(room, {
    type: "odd_result",
    boardIndex: game.boardIndex,
    winner,
    oddIndex: game.oddIndex,
    boardWins: wins,
    at: Date.now(),
  });
  if (winner && wins[winner] >= 2) {
    room.modeTimer = scheduleRoom(
      room,
      () => {
        room.modeTimer = null;
        finishRound(
          room,
          winner,
          `${room.players[winner].name} 三局两胜，抢先指认了 ${wins[winner]} 个异类。`,
        );
      },
      1700,
    );
    return;
  }
  room.modeTimer = scheduleRoom(
    room,
    () => {
      room.modeTimer = null;
      beginOddBoard(room);
    },
    1900,
  );
}

function createShuffledDeck() {
  const deck = [];
  for (const suit of CARD_SUITS) {
    for (const rank of CARD_RANKS) {
      deck.push({ rank, suit });
    }
  }
  for (let index = deck.length - 1; index > 0; index -= 1) {
    const swap = crypto.randomInt(index + 1);
    [deck[index], deck[swap]] = [deck[swap], deck[index]];
  }
  return deck;
}

function handValue(cards) {
  let total = 0;
  let aces = 0;
  for (const card of cards) {
    if (card.rank === "A") {
      aces += 1;
      total += 11;
    } else if (["J", "Q", "K"].includes(card.rank)) {
      total += 10;
    } else {
      total += Number(card.rank);
    }
  }
  while (total > 21 && aces > 0) {
    total -= 10;
    aces -= 1;
  }
  return total;
}

function blackjackSnapshot(room, slot) {
  const game = room.game;
  const other = slot === "a" ? "b" : "a";
  const revealed = game.revealed;
  return {
    type: "blackjack_state",
    serverTime: Date.now(),
    you: slot,
    hand: [...game.hands[slot]],
    total: handValue(game.hands[slot]),
    opponentCount: game.hands[other].length,
    opponentCards: revealed ? [...game.hands[other]] : null,
    opponentTotal: revealed ? handValue(game.hands[other]) : null,
    stand: game.stand[slot],
    opponentStand: game.stand[other],
    bust: game.bust[slot],
    opponentBust: game.bust[other],
    revealed,
    resolving: game.resolving,
    canAct:
      game.started &&
      !revealed &&
      !game.resolving &&
      !game.stand[slot] &&
      !game.bust[slot],
  };
}

function sendBlackjackState(
  room,
  slot,
  socket = room.players[slot]?.socket,
  extra = {},
) {
  if (room.game?.type !== "blackjack" || !socket) {
    return;
  }
  send(socket, { ...blackjackSnapshot(room, slot), ...extra });
}

function scheduleBlackjackResolve(room, delay) {
  if (room.phase !== "playing" || room.game?.type !== "blackjack") {
    return;
  }
  clearModeTimer(room);
  room.modeTimer = scheduleRoom(
    room,
    () => {
      room.modeTimer = null;
      resolveBlackjack(room);
    },
    delay,
  );
}

function dealBlackjack(room) {
  const game = room.game;
  if (room.phase !== "playing" || game?.type !== "blackjack") {
    return;
  }
  game.started = true;
  for (const slot of ["a", "b"]) {
    game.hands[slot] = [game.deck.pop(), game.deck.pop()];
    game.stand[slot] = false;
    game.bust[slot] = false;
  }
  for (const slot of ["a", "b"]) {
    sendBlackjackState(room, slot, undefined, { action: "deal" });
  }
  clearModeTimer(room);
  room.modeTimer = scheduleRoom(
    room,
    () => {
      room.modeTimer = null;
      if (
        room.phase !== "playing" ||
        room.game?.type !== "blackjack" ||
        game.revealed ||
        game.resolving
      ) {
        return;
      }
      for (const slot of ["a", "b"]) {
        if (!game.stand[slot] && !game.bust[slot]) {
          game.stand[slot] = true;
        }
      }
      for (const slot of ["a", "b"]) {
        sendBlackjackState(room, slot, undefined, { autoStand: true });
      }
      scheduleBlackjackResolve(room, 400);
    },
    12000,
  );
}

function resolveBlackjack(room) {
  const game = room.game;
  if (
    room.phase !== "playing" ||
    game?.type !== "blackjack" ||
    !game.started ||
    game.revealed ||
    game.resolving
  ) {
    return;
  }
  if (
    !(game.stand.a || game.bust.a) ||
    !(game.stand.b || game.bust.b)
  ) {
    return;
  }
  clearModeTimer(room);
  game.resolving = true;
  game.revealed = true;
  const totals = {
    a: handValue(game.hands.a),
    b: handValue(game.hands.b),
  };
  let winner;
  let detail;
  if (game.bust.a && game.bust.b) {
    if (totals.a === totals.b) {
      winner = randomItem(["a", "b"]);
      detail = `双方都爆牌了（${totals.a} : ${totals.b}），按手气判定。`;
    } else {
      winner = totals.a > totals.b ? "a" : "b";
      detail = `双方都爆牌了，${room.players[winner].name} 的 ${totals[winner]} 点更接近 21。`;
    }
  } else if (game.bust.a) {
    winner = "b";
    detail = `${room.players.a.name} 爆牌（${totals.a} 点），${room.players.b.name} 以 ${totals.b} 点获胜。`;
  } else if (game.bust.b) {
    winner = "a";
    detail = `${room.players.b.name} 爆牌（${totals.b} 点），${room.players.a.name} 以 ${totals.a} 点获胜。`;
  } else if (totals.a === totals.b) {
    winner = randomItem(["a", "b"]);
    detail = `双方都是 ${totals.a} 点，平分秋色，按手气判定。`;
  } else {
    winner = totals.a > totals.b ? "a" : "b";
    detail = `${room.players.a.name} ${totals.a} 点，${room.players.b.name} ${totals.b} 点，${room.players[winner].name} 更接近 21 点。`;
  }
  for (const slot of ["a", "b"]) {
    sendBlackjackState(room, slot, undefined, { reveal: true });
  }
  broadcast(room, {
    type: "blackjack_result",
    hands: { a: [...game.hands.a], b: [...game.hands.b] },
    totals,
    bust: { ...game.bust },
    winner,
    detail,
    at: Date.now(),
  });
  room.modeTimer = scheduleRoom(
    room,
    () => {
      room.modeTimer = null;
      finishRound(room, winner, detail);
    },
    2300,
  );
}

function handleBlackjackAction(room, slot, action) {
  const game = room.game;
  if (
    !game.started ||
    game.revealed ||
    game.resolving ||
    game.bust[slot] ||
    game.stand[slot]
  ) {
    return;
  }
  if (action === "hit") {
    if (!game.deck.length) {
      return;
    }
    clearModeTimer(room);
    const card = game.deck.pop();
    game.hands[slot].push(card);
    const total = handValue(game.hands[slot]);
    const busted = total > 21;
    if (busted) {
      game.bust[slot] = true;
    }
    if (busted || game.hands[slot].length >= 5) {
      game.stand[slot] = true;
    }
    for (const target of ["a", "b"]) {
      sendBlackjackState(room, target, undefined, {
        action: "hit",
        player: slot,
        busted,
      });
    }
  } else if (action === "stand") {
    clearModeTimer(room);
    game.stand[slot] = true;
    for (const target of ["a", "b"]) {
      sendBlackjackState(room, target, undefined, {
        action: "stand",
        player: slot,
      });
    }
  } else {
    return;
  }
  if (
    (game.stand.a || game.bust.a) &&
    (game.stand.b || game.bust.b)
  ) {
    scheduleBlackjackResolve(room, 950);
  } else {
    // Keep the slow player on the clock for the remainder of the round.
    room.modeTimer = scheduleRoom(
      room,
      () => {
        room.modeTimer = null;
        if (
          room.phase !== "playing" ||
          room.game?.type !== "blackjack" ||
          game.revealed ||
          game.resolving
        ) {
          return;
        }
        for (const target of ["a", "b"]) {
          if (!game.stand[target] && !game.bust[target]) {
            game.stand[target] = true;
          }
        }
        for (const target of ["a", "b"]) {
          sendBlackjackState(room, target, undefined, { autoStand: true });
        }
        scheduleBlackjackResolve(room, 400);
      },
      9000,
    );
  }
}

function beginMoleRound(room) {
  const game = room.game;
  if (room.phase !== "playing" || game?.type !== "mole") {
    return;
  }
  game.live = true;
  broadcast(room, { type: "mole_live", at: Date.now(), endAt: game.endAt });
  scheduleRoom(
    room,
    () => finishMole(room),
    Math.max(0, game.endAt - Date.now()),
  );
  scheduleRoom(room, () => spawnMole(room), 120);
}

function spawnMole(room) {
  const game = room.game;
  if (room.phase !== "playing" || game?.type !== "mole" || !game.live) {
    return;
  }
  const now = Date.now();
  if (now >= game.endAt - 150) {
    return;
  }
  const previous = game.active?.hole;
  let hole = crypto.randomInt(9);
  if (previous !== undefined && hole === previous) {
    hole = (hole + 1 + crypto.randomInt(8)) % 9;
  }
  const id = game.nextId;
  game.nextId += 1;
  const until = Math.min(now + 650, game.endAt);
  game.active = { id, hole, until };
  game.claims = { a: false, b: false };
  broadcast(room, { type: "mole_spawn", id, hole, until, at: now });
  scheduleRoom(
    room,
    () => {
      if (room.phase !== "playing" || room.game?.type !== "mole") {
        return;
      }
      if (room.game.active?.id === id) {
        room.game.active = null;
        broadcast(room, { type: "mole_hide", id, hole });
      }
    },
    650,
  );
  const gap = 170 + crypto.randomInt(140);
  scheduleRoom(room, () => spawnMole(room), 650 + gap);
}

function finishMole(room) {
  const game = room.game;
  if (room.phase !== "playing" || game?.type !== "mole" || !game.live) {
    return;
  }
  game.live = false;
  const a = game.hits.a;
  const b = game.hits.b;
  if (a > b) {
    finishRound(
      room,
      "a",
      `地鼠 ${a} : ${b}，${room.players.a.name} 敲中了更多。`,
      1600,
    );
  } else if (b > a) {
    finishRound(
      room,
      "b",
      `地鼠 ${b} : ${a}，${room.players.b.name} 敲中了更多。`,
      1600,
    );
  } else {
    const winner = randomItem(["a", "b"]);
    finishRound(
      room,
      winner,
      `双方都敲中 ${a} 只地鼠，最后一锤按手气判定。`,
      1600,
    );
  }
}

function handleMoleInput(room, slot, choice) {
  const game = room.game;
  if (!Number.isInteger(choice) || choice < 0 || choice >= 9) {
    return;
  }
  const now = Date.now();
  if (!game.live || now > game.endAt) {
    return;
  }
  if (now - (game.lastTapAt[slot] || 0) < 80) {
    return;
  }
  game.lastTapAt[slot] = now;
  const active = game.active;
  if (!active || active.hole !== choice || now > active.until) {
    return;
  }
  if (game.claims[slot]) {
    return;
  }
  game.claims[slot] = true;
  game.hits[slot] += 1;
  broadcast(room, {
    type: "mole_hit",
    id: active.id,
    hole: choice,
    player: slot,
    hits: { ...game.hits },
  });
}

function otherSlot(slot) {
  return slot === "a" ? "b" : "a";
}

function ticState(room, extra = {}) {
  const game = room.game;
  return {
    type: "tic_state",
    board: [...game.board],
    turn: game.turn,
    marks: { ...game.marks },
    firstPlayer: game.firstPlayer,
    subRound: game.subRound,
    draws: game.draws,
    resolving: game.resolving,
    winner: game.winner,
    winningLine: game.winningLine ? [...game.winningLine] : null,
    draw: game.draw,
    ...extra,
  };
}

function armTicTimeout(room) {
  clearModeTimer(room);
  room.modeTimer = scheduleRoom(
    room,
    () => {
      room.modeTimer = null;
      const game = room.game;
      if (
        room.phase !== "playing" ||
        game?.type !== "tictactoe" ||
        game.resolving ||
        game.draw
      ) {
        return;
      }
      const empty = game.board
        .map((value, index) => (value === null ? index : -1))
        .filter((index) => index >= 0);
      if (empty.length) {
        applyTicMove(room, game.turn, randomItem(empty), { auto: true });
      }
    },
    10000,
  );
}

function applyTicMove(room, slot, index, options = {}) {
  const game = room.game;
  if (
    room.phase !== "playing" ||
    game?.type !== "tictactoe" ||
    game.resolving ||
    game.draw ||
    game.turn !== slot ||
    !Number.isInteger(index) ||
    index < 0 ||
    index >= 9 ||
    game.board[index] !== null
  ) {
    return;
  }
  clearModeTimer(room);
  game.board[index] = slot;
  const line = TIC_LINES.find((cells) =>
    cells.every((cell) => game.board[cell] === slot),
  );
  const meta = {
    auto: Boolean(options.auto),
    lastMove: index,
    lastPlayer: slot,
    at: Date.now(),
  };
  if (line) {
    game.resolving = true;
    game.winner = slot;
    game.winningLine = line;
    game.turn = null;
    broadcast(room, ticState(room, meta));
    room.modeTimer = scheduleRoom(
      room,
      () => {
        room.modeTimer = null;
        finishRound(
          room,
          slot,
          `${room.players[slot].name} 用 ${game.marks[slot]} 连成一线，拿下井字棋。`,
        );
      },
      1800,
    );
    return;
  }
  if (game.board.every((cell) => cell !== null)) {
    game.resolving = true;
    game.draw = true;
    game.turn = null;
    broadcast(room, ticState(room, meta));
    room.modeTimer = scheduleRoom(
      room,
      () => {
        room.modeTimer = null;
        if (room.phase !== "playing" || room.game?.type !== "tictactoe") {
          return;
        }
        game.draws += 1;
        if (game.draws >= 3) {
          const winner = randomItem(["a", "b"]);
          finishRound(
            room,
            winner,
            "连续三盘井字棋都下成了平局，按手气判定。",
          );
          return;
        }
        game.board = Array(9).fill(null);
        game.firstPlayer = otherSlot(game.firstPlayer);
        game.turn = game.firstPlayer;
        game.subRound += 1;
        game.resolving = false;
        game.winner = null;
        game.winningLine = null;
        game.draw = false;
        broadcast(room, {
          type: "tic_reset",
          board: [...game.board],
          turn: game.turn,
          firstPlayer: game.firstPlayer,
          marks: { ...game.marks },
          subRound: game.subRound,
          draws: game.draws,
          at: Date.now(),
        });
        armTicTimeout(room);
      },
      2200,
    );
    return;
  }
  game.turn = otherSlot(slot);
  broadcast(room, ticState(room, meta));
  armTicTimeout(room);
}

function gomokuState(room, extra = {}) {
  const game = room.game;
  return {
    type: "gomoku_state",
    size: game.size,
    board: [...game.board],
    turn: game.turn,
    marks: { ...game.marks },
    firstPlayer: game.firstPlayer,
    moves: game.moves,
    resolving: game.resolving,
    winner: game.winner,
    winningLine: game.winningLine ? [...game.winningLine] : null,
    ...extra,
  };
}

function armGomokuTimeout(room) {
  clearModeTimer(room);
  room.modeTimer = scheduleRoom(
    room,
    () => {
      room.modeTimer = null;
      const game = room.game;
      if (
        room.phase !== "playing" ||
        game?.type !== "gomoku" ||
        game.resolving
      ) {
        return;
      }
      const empty = [];
      const occupied = [];
      for (let index = 0; index < game.board.length; index += 1) {
        if (game.board[index] === null) {
          empty.push(index);
        } else {
          occupied.push(index);
        }
      }
      if (!empty.length) {
        return;
      }
      let candidates = empty;
      if (occupied.length) {
        const near = new Set();
        for (const cell of occupied) {
          const row = Math.floor(cell / game.size);
          const col = cell % game.size;
          for (let dr = -1; dr <= 1; dr += 1) {
            for (let dc = -1; dc <= 1; dc += 1) {
              const nr = row + dr;
              const nc = col + dc;
              if (nr < 0 || nr >= game.size || nc < 0 || nc >= game.size) {
                continue;
              }
              const neighbor = nr * game.size + nc;
              if (game.board[neighbor] === null) {
                near.add(neighbor);
              }
            }
          }
        }
        if (near.size) {
          candidates = [...near];
        }
      }
      applyGomokuMove(room, game.turn, randomItem(candidates), {
        auto: true,
      });
    },
    15000,
  );
}

function gomokuWinningLine(board, size, index, slot) {
  const row = Math.floor(index / size);
  const col = index % size;
  for (const [dr, dc] of GOMOKU_DIRECTIONS) {
    const cells = [index];
    for (const sign of [-1, 1]) {
      let r = row + dr * sign;
      let c = col + dc * sign;
      while (
        r >= 0 &&
        r < size &&
        c >= 0 &&
        c < size &&
        board[r * size + c] === slot
      ) {
        const cell = r * size + c;
        if (sign < 0) {
          cells.unshift(cell);
        } else {
          cells.push(cell);
        }
        r += dr * sign;
        c += dc * sign;
      }
    }
    if (cells.length >= 5) {
      return cells;
    }
  }
  return null;
}

function applyGomokuMove(room, slot, index, options = {}) {
  const game = room.game;
  if (
    room.phase !== "playing" ||
    game?.type !== "gomoku" ||
    game.resolving ||
    game.turn !== slot ||
    !Number.isInteger(index) ||
    index < 0 ||
    index >= game.board.length ||
    game.board[index] !== null
  ) {
    return;
  }
  clearModeTimer(room);
  game.board[index] = slot;
  game.moves += 1;
  const line = gomokuWinningLine(game.board, game.size, index, slot);
  const meta = {
    auto: Boolean(options.auto),
    lastMove: index,
    lastPlayer: slot,
    at: Date.now(),
  };
  if (line) {
    game.resolving = true;
    game.winner = slot;
    game.winningLine = line;
    game.turn = null;
    broadcast(room, gomokuState(room, meta));
    room.modeTimer = scheduleRoom(
      room,
      () => {
        room.modeTimer = null;
        finishRound(
          room,
          slot,
          `${room.players[slot].name} 执${game.marks[slot]}连成五子，赢下棋局。`,
        );
      },
      1900,
    );
    return;
  }
  if (game.moves >= game.board.length) {
    game.resolving = true;
    game.turn = null;
    broadcast(room, gomokuState(room, meta));
    const winner = randomItem(["a", "b"]);
    room.modeTimer = scheduleRoom(
      room,
      () => {
        room.modeTimer = null;
        finishRound(room, winner, "棋盘下满了仍未分胜负，按手气判定。");
      },
      1900,
    );
    return;
  }
  game.turn = otherSlot(slot);
  broadcast(room, gomokuState(room, meta));
  armGomokuTimeout(room);
}

function showQuestion(room) {
  if (room.phase !== "result" || !room.lastResult) {
    return;
  }

  const question = pickQuestion(room);
  room.lastQuestion = question.text;
  if (!Array.isArray(room.questionHistory)) {
    room.questionHistory = [];
  }
  room.questionHistory.push(question.text);
  if (room.questionHistory.length > 12) {
    room.questionHistory.shift();
  }
  const winner = room.lastResult.winner;
  const loser = winner === "a" ? "b" : "a";
  room.phase = "question";
  room.question = {
    round: room.round,
    winner,
    loser,
    tag: question.tag,
    text: question.text,
    answer: "",
    rejections: 0,
  };

  broadcast(room, {
    type: "question",
    ...room.question,
    scores: room.lastResult.scores,
  });
  sendRoomState(room);
}

function handleGameInput(room, slot, message = {}) {
  if (room.phase !== "playing" || !room.game) {
    return;
  }
  const now = Date.now();
  const game = room.game;

  if (game.type === "reaction") {
    if (!game.live) {
      finishRound(
        room,
        slot === "a" ? "b" : "a",
        `${room.players[slot].name} 抢先了一步，信号还没有亮。`,
        1700,
      );
      return;
    }
    finishRound(
      room,
      slot,
      `${room.players[slot].name} 先接住了信号。`,
      1700,
    );
    return;
  }

  if (game.type === "tap") {
    if (!game.live || now > game.endAt) {
      return;
    }
    if (now - (game.lastTapAt[slot] || 0) < 15) {
      return;
    }
    game.lastTapAt[slot] = now;
    game.counts[slot] += 1;
    if (game.firstTapAt[slot] === null) {
      game.firstTapAt[slot] = now;
    }
    broadcast(room, {
      type: "tap_update",
      counts: game.counts,
    });
    return;
  }

  if (game.type === "precision") {
    if (game.locks[slot] !== null) {
      return;
    }
    const elapsed = Math.max(0, now - game.startAt);
    const position = Math.max(0, Math.min(100, (elapsed / 6100) * 100));
    game.locks[slot] = position;
    game.lockTimes[slot] = now;
    broadcast(room, {
      type: "precision_locked",
      player: slot,
      position: Math.round(position * 10) / 10,
      locks: serializeGame(room).locks,
    });
    if (game.locks.a !== null && game.locks.b !== null) {
      finishPrecision(room);
    }
    return;
  }

  if (game.type === "dice") {
    startDiceRoll(room, slot, false);
    return;
  }

  if (game.type === "rps") {
    if (game.resolving || game.picks[slot] !== null) {
      return;
    }
    const choice = message.choice;
    if (typeof choice !== "string" || !Object.hasOwn(RPS_CHOICES, choice)) {
      return;
    }
    game.picks[slot] = choice;
    broadcast(room, {
      type: "rps_locked",
      player: slot,
      locked: { a: Boolean(game.picks.a), b: Boolean(game.picks.b) },
      auto: false,
    });
    if (game.picks.a && game.picks.b) {
      resolveRps(room);
    }
    return;
  }

  if (game.type === "coin") {
    if (game.resolving || game.picks[slot] !== null) {
      return;
    }
    const choice = message.choice;
    if (typeof choice !== "string" || !Object.hasOwn(COIN_FACES, choice)) {
      return;
    }
    game.picks[slot] = choice;
    broadcast(room, {
      type: "coin_locked",
      player: slot,
      locked: { a: Boolean(game.picks.a), b: Boolean(game.picks.b) },
      auto: false,
    });
    if (game.picks.a && game.picks.b) {
      resolveCoin(room);
    }
    return;
  }

  if (game.type === "quiz") {
    if (game.resolving || game.resolved || !game.prompt) {
      return;
    }
    const choice = Number(message.choice);
    if (
      !Number.isInteger(choice) ||
      choice < 0 ||
      choice >= game.options.length ||
      game.locked[slot]
    ) {
      return;
    }
    if (choice === game.answer) {
      game.resolved = true;
      revealQuiz(room, { winner: slot, timeout: false });
      room.modeTimer = scheduleRoom(
        room,
        () => {
          room.modeTimer = null;
          finishRound(
            room,
            slot,
            `${room.players[slot].name} 抢先算出 ${game.prompt} = ${game.options[game.answer]}。`,
          );
        },
        1500,
      );
    } else {
      game.locked[slot] = true;
      broadcast(room, {
        type: "quiz_locked",
        player: slot,
        locked: { ...game.locked },
        choice,
      });
      if (game.locked.a && game.locked.b) {
        revealQuiz(room, { winner: null, timeout: false });
        room.modeTimer = scheduleRoom(
          room,
          () => {
            room.modeTimer = null;
            beginQuizQuestion(room);
          },
          2100,
        );
      }
    }
    return;
  }

  if (game.type === "memory") {
    handleMemoryInput(room, slot, parseChoice(message.choice));
    return;
  }

  if (game.type === "odd") {
    if (game.resolving || !game.cells.length || game.locked[slot]) {
      return;
    }
    const choice = parseChoice(message.choice);
    if (!Number.isInteger(choice) || choice < 0 || choice >= 25) {
      return;
    }
    if (choice === game.oddIndex) {
      resolveOddBoard(room, slot);
      return;
    }
    game.locked[slot] = true;
    broadcast(room, {
      type: "odd_locked",
      player: slot,
      locked: { ...game.locked },
      choice,
    });
    if (game.locked.a && game.locked.b) {
      resolveOddBoard(room, null);
    }
    return;
  }

  if (game.type === "blackjack") {
    handleBlackjackAction(room, slot, message.action);
    return;
  }

  if (game.type === "mole") {
    handleMoleInput(room, slot, parseChoice(message.choice));
    return;
  }

  if (game.type === "tictactoe") {
    applyTicMove(room, slot, parseChoice(message.choice));
    return;
  }

  if (game.type === "gomoku") {
    applyGomokuMove(room, slot, parseChoice(message.choice));
    return;
  }
}

function resetRoomToWaiting(room, remainingSlot) {
  clearRoomTimers(room);
  room.host = remainingSlot;
  room.phase = "waiting";
  room.round = 1;
  room.game = null;
  room.modeHistory = [];
  room.questionHistory = [];
  room.lastQuestion = null;
  room.lastResult = null;
  room.question = null;
  room.modeTimer = null;
  room.ready = { a: false, b: false };
  room.readyScheduled = false;
  room.pendingResult = null;
  room.nextMode = null;
  if (room.players[remainingSlot]) {
    room.players[remainingSlot].score = 0;
  }
}

function removePlayerFromRoom(room, slot, socket) {
  const player = room.players[slot];
  if (!player) {
    return;
  }
  clearRoomTimers(room);
  player.voice = false;
  player.socket = null;
  player.connected = false;
  room.players[slot] = null;
  if (socket) {
    clientMeta.delete(socket);
  }

  const remainingSlot = slot === "a" ? "b" : "a";
  const remaining = room.players[remainingSlot];
  if (!remaining || !remaining.connected) {
    rooms.delete(room.code);
    return;
  }

  resetRoomToWaiting(room, remainingSlot);
  broadcastRoomStateAndPresence(room);
}

function handleMessage(socket, message) {
  if (
    !message ||
    typeof message !== "object" ||
    typeof message.type !== "string"
  ) {
    return;
  }

  if (message.type === "create_room") {
    const existing = getClientRoom(socket);
    if (existing) {
      removePlayerFromRoom(existing.room, existing.slot, socket);
    }
    const room = {
      code: createRoomCode(),
      host: "a",
      round: 1,
      phase: "waiting",
      players: { a: makePlayer(message.name), b: null },
      game: null,
      modeHistory: [],
      questionHistory: [],
      lastQuestion: null,
      lastResult: null,
      question: null,
      timers: new Set(),
      modeTimer: null,
      ready: { a: false, b: false },
      readyScheduled: false,
      pendingResult: null,
      nextMode: null,
      createdAt: Date.now(),
      emptySince: null,
    };
    rooms.set(room.code, room);
    attachPlayer(room, "a", socket);
    sendRoomState(room);
    return;
  }

  if (message.type === "join_room") {
    const code = sanitizeCode(message.code);
    const room = rooms.get(code);
    const existing = getClientRoom(socket);
    if (!room) {
      sendError(socket, "没有找到这个房间，请检查房间号。");
      return;
    }
    if (existing?.room === room) {
      sendError(socket, "你已经在这个房间里了。");
      return;
    }
    if (existing) {
      removePlayerFromRoom(existing.room, existing.slot, socket);
    }
    if (room.players.b?.connected) {
      sendError(socket, "这个房间已经有两位玩家了。");
      return;
    }
    if (room.players.b) {
      // The previous guest dropped off; a new guest may take the open seat.
      room.players.b = null;
      resetRoomToWaiting(room, "a");
    }
    room.players.b = makePlayer(message.name);
    attachPlayer(room, "b", socket);
    sendRoomState(room);
    broadcastVoicePresence(room);
    return;
  }

  if (message.type === "reconnect") {
    const found = findRoomByToken(message.code, message.token);
    if (!found) {
      sendError(socket, "房间已经关闭，请重新创建或加入。");
      return;
    }
    const existing = getClientRoom(socket);
    if (existing && existing.room !== found.room) {
      removePlayerFromRoom(existing.room, existing.slot, socket);
    }
    attachPlayer(found.room, found.slot, socket);
    sendCurrentState(found.room, socket);
    return;
  }

  const context = getClientRoom(socket);
  if (!context) {
    sendError(socket, "你还没有加入房间。");
    return;
  }
  const { room, slot } = context;

  if (message.type === "start_round") {
    if (room.host !== slot) {
      sendError(socket, "只有房主可以开始第一局。");
      return;
    }
    if (!room.players.b) {
      sendError(socket, "等对方加入后再开始。");
      return;
    }
    if (room.phase !== "waiting") {
      return;
    }
    if (!room.players.a?.connected || !room.players.b?.connected) {
      sendError(socket, "对方暂时离线，等重新连接后再开始。");
      sendRoomState(room);
      return;
    }
    enterReadyPhase(room);
    return;
  }

  if (message.type === "player_ready") {
    markPlayerReady(room, slot);
    return;
  }

  if (message.type === "game_input") {
    handleGameInput(room, slot, message);
    return;
  }

  if (message.type === "submit_answer") {
    if (room.phase !== "question" || !room.question) {
      return;
    }
    if (room.question.loser !== slot) {
      sendError(socket, "这一题由输家回答，赢家可以等一会儿。");
      return;
    }
    const answer = String(message.answer || "").trim().slice(0, 180);
    if (!answer) {
      sendError(socket, "先留下一句真心话。");
      return;
    }

    room.question.answer = answer;
    room.phase = "answer_submitted";
    broadcast(room, {
      type: "answer_submitted",
      round: room.round,
      loser: room.question.loser,
      winner: room.question.winner,
      answer,
      rejections: room.question.rejections || 0,
      canReject: (room.question.rejections || 0) < 1,
    });
    sendRoomState(room);
    return;
  }

  if (message.type === "review_answer") {
    if (room.phase !== "answer_submitted" || !room.question?.answer) {
      return;
    }
    if (room.question.winner !== slot) {
      sendError(socket, "这一题由获胜方来决定满不满意。");
      return;
    }
    const decision = message.decision;
    if (decision === "reject") {
      if ((room.question.rejections || 0) >= 1) {
        sendError(socket, "每一题最多只能退回一次，这次需要接受对方的回答。");
        return;
      }
      room.question.rejections = 1;
      room.question.answer = "";
      room.phase = "question";
      broadcast(room, {
        type: "answer_rejected",
        round: room.round,
        winner: room.question.winner,
        loser: room.question.loser,
        tag: room.question.tag,
        text: room.question.text,
        rejections: 1,
        canReject: false,
      });
      sendRoomState(room);
      return;
    }
    if (decision !== "accept") {
      return;
    }
    const previousRound = room.round;
    const reviewed = {
      round: previousRound,
      winner: room.question.winner,
      loser: room.question.loser,
      answer: room.question.answer,
    };
    broadcast(room, { type: "answer_accepted", ...reviewed });
    room.round += 1;
    enterReadyPhase(room);
    return;
  }

  if (message.type === "voice_ready") {
    room.players[slot].voice = true;
    broadcastVoicePresence(room);
    return;
  }

  if (message.type === "voice_leave") {
    room.players[slot].voice = false;
    broadcastVoicePresence(room);
    return;
  }

  if (message.type === "voice_signal") {
    const payload = message.payload;
    if (
      !payload ||
      typeof payload !== "object" ||
      !["offer", "answer", "candidate"].includes(payload.kind)
    ) {
      return;
    }
    const targetSlot = slot === "a" ? "b" : "a";
    const target = room.players[targetSlot];
    if (target?.socket && target.voice) {
      send(target.socket, {
        type: "voice_signal",
        from: slot,
        payload,
      });
    }
    return;
  }

  if (message.type === "leave_room") {
    removePlayerFromRoom(room, slot, socket);
    return;
  }

  if (message.type === "set_name") {
    if (room.phase !== "waiting") {
      sendError(socket, "开始游戏后就不能再修改昵称了。");
      return;
    }
    const name = sanitizeName(message.name, "");
    if (!name) {
      sendError(socket, "昵称不能为空。");
      return;
    }
    room.players[slot].name = name;
    sendRoomState(room);
  }
}

function broadcastRoomStateAndPresence(room) {
  sendRoomState(room);
  broadcastVoicePresence(room);
}

function sendText(response, status, text, extraHeaders = {}) {
  response.writeHead(status, {
    ...SECURITY_HEADERS,
    "Content-Type": "text/plain; charset=utf-8",
    ...extraHeaders,
  });
  response.end(text);
}

const server = http.createServer((request, response) => {
  if (request.method !== "GET" && request.method !== "HEAD") {
    sendText(response, 405, "Method not allowed", { Allow: "GET, HEAD" });
    return;
  }

  let requestPath;
  try {
    requestPath = decodeURIComponent((request.url || "/").split("?")[0]);
  } catch {
    sendText(response, 400, "Bad request");
    return;
  }

  // Only serve an explicit allowlist so source files, tests and config stay private.
  const asset = STATIC_FILES.get(requestPath);
  if (!asset) {
    sendText(response, 404, "Not found");
    return;
  }

  fs.readFile(path.join(root, asset.file), (error, content) => {
    if (error) {
      sendText(response, 500, "Server error");
      return;
    }
    response.writeHead(200, {
      ...SECURITY_HEADERS,
      "Content-Type": asset.type,
      "Content-Length": content.length,
      "Cache-Control": "no-cache",
    });
    if (request.method === "HEAD") {
      response.end();
      return;
    }
    response.end(content);
  });
});

function createMessageLimiter() {
  const capacity = 150;
  const refillPerSecond = 60;
  let tokens = capacity;
  let updatedAt = Date.now();
  return function allowMessage() {
    const now = Date.now();
    const elapsed = Math.max(0, now - updatedAt) / 1000;
    updatedAt = now;
    tokens = Math.min(capacity, tokens + elapsed * refillPerSecond);
    if (tokens < 1) {
      return false;
    }
    tokens -= 1;
    return true;
  };
}

const websocketServer = new WebSocketServer({ server, maxPayload: 16 * 1024 });

websocketServer.on("connection", (socket) => {
  socket.isAlive = true;
  const allowMessage = createMessageLimiter();
  socket.on("pong", () => {
    socket.isAlive = true;
  });

  socket.on("message", (data) => {
    if (!allowMessage()) {
      return;
    }
    let message;
    try {
      message = JSON.parse(data.toString());
    } catch {
      sendError(socket, "消息格式不正确。");
      return;
    }
    try {
      handleMessage(socket, message);
    } catch (error) {
      console.error("Failed to handle message:", error);
      sendError(socket, "服务器处理消息时出了点问题，请重试。");
    }
  });

  socket.on("close", () => {
    const context = getClientRoom(socket);
    if (!context) {
      return;
    }
    const { room, slot } = context;
    const player = room.players[slot];
    if (player?.socket === socket) {
      player.socket = null;
      player.connected = false;
      player.voice = false;
      const nobodyConnected = Object.values(room.players).every(
        (item) => !item?.connected,
      );
      if (nobodyConnected) {
        room.emptySince = Date.now();
      }
      sendRoomState(room);
      broadcastVoicePresence(room);
    }
    clientMeta.delete(socket);
  });
});

const heartbeat = setInterval(() => {
  for (const socket of websocketServer.clients) {
    if (socket.isAlive === false) {
      socket.terminate();
      continue;
    }
    socket.isAlive = false;
    socket.ping();
  }
}, 30000);

const cleanup = setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) {
    const nobodyConnected = Object.values(room.players).every(
      (player) => !player?.connected,
    );
    if (nobodyConnected && room.emptySince && now - room.emptySince > ROOM_TTL_MS) {
      clearRoomTimers(room);
      rooms.delete(code);
    }
  }
}, 30 * 60 * 1000);

server.on("close", () => {
  clearInterval(heartbeat);
  clearInterval(cleanup);
});

function shutdown(signal) {
  console.log(`Received ${signal}, shutting down.`);
  clearInterval(heartbeat);
  clearInterval(cleanup);
  for (const socket of websocketServer.clients) {
    try {
      socket.close(1001, "Server shutting down");
    } catch {
      // The socket may already be closing.
    }
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));

server.listen(port, "0.0.0.0", () => {
  const address = server.address();
  const listeningPort =
    address && typeof address === "object" ? address.port : port;
  console.log(`Two Hearts game running at http://127.0.0.1:${listeningPort}`);
  for (const addresses of Object.values(os.networkInterfaces())) {
    for (const address of addresses || []) {
      if (address.family === "IPv4" && !address.internal) {
        console.log(
          `LAN invite address: http://${address.address}:${listeningPort}`,
        );
      }
    }
  }
});
