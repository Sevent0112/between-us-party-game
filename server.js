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
  },
  tap: {
    type: "tap",
    tag: "手速 · SPEED",
    title: "手速风暴",
    description: "倒计时结束后，在 6 秒内尽可能多地敲击。两边实时计数。",
    duration: "6 秒决战",
  },
  color: {
    type: "color",
    tag: "注意力 · FOCUS",
    title: "情绪色卡",
    description: "跟着双方同时看到的颜色提示，抢按正确按键。一共 8 张。",
    duration: "8 次抢答",
  },
  precision: {
    type: "precision",
    tag: "时机 · TIMING",
    title: "心跳止点",
    description: "指针同时前进，在靠近金色中心时按停。每人只有一次机会。",
    duration: "约 7 秒",
  },
  dice: {
    type: "dice",
    tag: "手气 · LUCK",
    title: "摇色子比大小",
    description: "双方各摇一颗色子，点数大的获胜。平局就重新再摇一轮。",
    duration: "一点定胜负",
  },
  rps: {
    type: "rps",
    tag: "心理 · DUEL",
    title: "石头剪刀布",
    description: "同时亮出石头、剪刀或布，赢过对方的手势。平局就再猜一次。",
    duration: "三选一对决",
  },
  quiz: {
    type: "quiz",
    tag: "脑力 · BRAIN",
    title: "心算抢答",
    description: "同一道算术题，谁先选出正确答案谁赢；选错会暂时失去这一题的作答机会。",
    duration: "4 选 1 抢答",
  },
  coin: {
    type: "coin",
    tag: "运气 · COIN",
    title: "幸运硬币",
    description: "各自猜正反面，再由服务器抛出硬币。两人猜得不一样时，猜中的一方获胜；猜成一样就重新抛。",
    duration: "猜正反",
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
  if (game.type === "color") {
    return {
      type: game.type,
      index: game.index,
      target: game.target,
      sprintWins: game.sprintWins,
      locked: game.locked,
      resolved: game.resolved,
    };
  }
  if (game.type === "dice") {
    return {
      type: game.type,
      rolls: game.rolls,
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

  if (room.phase === "playing" && room.game) {
    send(socket, {
      ...roundStartPayload(room),
      type: "sync_state",
    });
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
    3,
  );
  const excluded = new Set(history.slice(-avoidCount));
  const choices = MODE_POOL.filter((type) => !excluded.has(type));
  return randomItem(choices.length ? choices : MODE_POOL);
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

  const type = pickMode(room);
  if (!Array.isArray(room.modeHistory)) {
    room.modeHistory = [];
  }
  room.modeHistory.push(type);
  if (room.modeHistory.length > 8) {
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
  } else if (type === "color") {
    room.game = {
      type,
      index: 0,
      target: null,
      sprintWins: { a: 0, b: 0 },
      locked: { a: false, b: false },
      resolved: false,
      lastSprintWinner: null,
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
  } else {
    room.game = {
      type: "coin",
      picks: { a: null, b: null },
      face: null,
      resolving: false,
      tieRounds: 0,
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
  } else if (type === "color") {
    scheduleRoom(room, () => beginColorCard(room), 650);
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
  }

  return true;
}

function finishRound(room, winner, detail) {
  if (room.phase !== "playing" || !room.players[winner]) {
    return;
  }

  clearRoomTimers(room);
  room.phase = "result";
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

  finishRound(room, winner, detail);
}

function beginColorCard(room) {
  if (room.phase !== "playing" || room.game?.type !== "color") {
    return;
  }
  if (room.game.index >= 8) {
    finishColor(room);
    return;
  }

  room.game.index += 1;
  room.game.target = randomItem(["a", "b"]);
  room.game.locked = { a: false, b: false };
  room.game.resolved = false;
  broadcast(room, {
    type: "color_round",
    index: room.game.index,
    target: room.game.target,
    sprintWins: room.game.sprintWins,
    at: Date.now(),
  });

  clearModeTimer(room);
  room.modeTimer = scheduleRoom(room, () => advanceColor(room), 1250);
}

function advanceColor(room) {
  clearModeTimer(room);
  if (room.phase !== "playing" || room.game?.type !== "color") {
    return;
  }
  room.game.resolved = true;
  broadcast(room, {
    type: "color_resolved",
    winner: null,
    index: room.game.index,
    sprintWins: room.game.sprintWins,
  });
  scheduleRoom(room, () => beginColorCard(room), 480);
}

function finishColor(room) {
  const wins = room.game.sprintWins;
  let winner;
  let detail;
  if (wins.a > wins.b) {
    winner = "a";
    detail = `${wins.a} : ${wins.b}，抓住了更多颜色。`;
  } else if (wins.b > wins.a) {
    winner = "b";
    detail = `${wins.a} : ${wins.b}，注意力更稳定。`;
  } else {
    winner = room.game.lastSprintWinner || randomItem(["a", "b"]);
    detail = `双方各抢到 ${wins.a} 张，最后一张色卡决定胜负。`;
  }
  finishRound(room, winner, detail);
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

  finishRound(room, winner, detail);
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
        if (game.rolls[slot] === null) {
          game.rolls[slot] = crypto.randomInt(1, 7);
          broadcast(room, {
            type: "dice_rolled",
            player: slot,
            value: game.rolls[slot],
            rolls: game.rolls,
            auto: true,
          });
        }
      }
      resolveDice(room);
    },
    9000,
  );
}

function resolveDice(room) {
  const game = room.game;
  if (
    room.phase !== "playing" ||
    game?.type !== "dice" ||
    game.resolving ||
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

function showQuestion(room) {
  if (room.phase !== "result" || !room.lastResult) {
    return;
  }

  let choices = QUESTIONS.filter(
    (question) => question.text !== room.lastQuestion,
  );
  if (!choices.length) {
    choices = QUESTIONS;
  }
  const question = randomItem(choices);
  room.lastQuestion = question.text;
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
      );
      return;
    }
    finishRound(room, slot, `${room.players[slot].name} 先接住了信号。`);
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

  if (game.type === "color") {
    if (game.resolved || !game.target || game.locked[slot]) {
      return;
    }
    if (slot === game.target) {
      game.resolved = true;
      game.sprintWins[slot] += 1;
      game.lastSprintWinner = slot;
      clearModeTimer(room);
      broadcast(room, {
        type: "color_resolved",
        winner: slot,
        index: game.index,
        sprintWins: game.sprintWins,
      });
      scheduleRoom(room, () => beginColorCard(room), 540);
    } else {
      game.locked[slot] = true;
      broadcast(room, {
        type: "color_locked",
        player: slot,
        locked: game.locked,
      });
      if (game.locked.a && game.locked.b) {
        clearModeTimer(room);
        game.resolved = true;
        room.modeTimer = scheduleRoom(room, () => beginColorCard(room), 400);
      }
    }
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
    if (game.resolving || game.rolls[slot] !== null) {
      return;
    }
    game.rolls[slot] = crypto.randomInt(1, 7);
    broadcast(room, {
      type: "dice_rolled",
      player: slot,
      value: game.rolls[slot],
      rolls: game.rolls,
      auto: false,
    });
    resolveDice(room);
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
  }
}

function resetRoomToWaiting(room, remainingSlot) {
  clearRoomTimers(room);
  room.host = remainingSlot;
  room.phase = "waiting";
  room.round = 1;
  room.game = null;
  room.modeHistory = [];
  room.lastQuestion = null;
  room.lastResult = null;
  room.question = null;
  room.modeTimer = null;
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
      lastQuestion: null,
      lastResult: null,
      question: null,
      timers: new Set(),
      modeTimer: null,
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
    if (!startRound(room)) {
      sendError(socket, "对方暂时离线，等重新连接后再开始。");
      sendRoomState(room);
    }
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
    if (!room.players.a?.connected || !room.players.b?.connected) {
      sendError(socket, "对方暂时离线，等重新连接后再继续。");
      sendRoomState(room);
      return;
    }
    broadcast(room, { type: "answer_accepted", ...reviewed });
    room.round += 1;
    room.phase = "waiting";
    if (!startRound(room)) {
      room.round = previousRound;
      room.phase = "answer_submitted";
      sendError(socket, "对方暂时离线，等重新连接后再继续。");
      sendRoomState(room);
    }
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
