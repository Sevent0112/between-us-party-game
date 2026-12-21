"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { WebSocket, WebSocketServer } = require("ws");
const { pickQuestion } = require("./questions");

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

const { GAME_TYPES, MODES, initGames, getGame } = require("./games");

const ALL_MODES = GAME_TYPES;

function parseModePool(value) {
  const requested = String(value || "")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter((item) => ALL_MODES.includes(item));
  return requested.length ? [...new Set(requested)] : ALL_MODES;
}

const MODE_POOL = parseModePool(process.env.GAME_MODES);

const TURN_URLS = String(process.env.TURN_URLS || "")
  .split(",")
  .map((item) => item.trim())
  .filter(Boolean);
const ICE_SERVERS = [
  {
    urls: [
      "stun:stun.cloudflare.com:3478",
      "stun:stun.qq.com:3478",
      "stun:stun.chat.bilibili.com:3478",
      "stun:stun.l.google.com:19302",
      "stun:stun1.l.google.com:19302",
    ],
  },
];
if (TURN_URLS.length) {
  ICE_SERVERS.push({
    urls: TURN_URLS,
    username: process.env.TURN_USERNAME || "",
    credential: process.env.TURN_CREDENTIAL || "",
  });
}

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
  const definition = getGame(game.type);
  return definition ? definition.serialize(game) : null;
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
    if (room.phase === "playing" && room.game.type === "blackjack" && room.game.started) {
      const slot = room.players.a?.socket === socket ? "a" : "b";
      getGame("blackjack")?.sendPrivateState?.(room, slot, socket);
    }
  } else if (room.phase === "picking" && room.lastResult) {
    const winner = room.lastResult.winner;
    const loser = winner === "a" ? "b" : "a";
    send(socket, {
      type: "question_picking",
      round: room.round,
      winner,
      loser,
      scores: room.lastResult.scores,
      serverTime: Date.now(),
    });
    if (room.players[winner]?.socket === socket) {
      sendQuestionCandidate(room);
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
    if (room.phase === "swap_requested") {
      send(socket, {
        type: "swap_requested",
        round: room.round,
        winner: room.question.winner,
        loser: room.question.loser,
        tag: room.question.tag,
        text: room.question.text,
        sharp: Boolean(room.question.sharp),
      });
    } else if (room.phase === "answer_submitted") {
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

initGames({
  broadcast,
  send,
  scheduleRoom,
  clearModeTimer,
  finishRound,
  randomItem,
  parseChoice,
  otherSlot,
  serializeGame,
});

function enterReadyPhase(room) {
  clearRoomTimers(room);
  room.phase = "ready";
  room.ready = { a: false, b: false };
  room.readyScheduled = false;
  room.game = null;
  room.question = null;
  room.lastResult = null;
  room.pendingResult = null;
  room.questionDraft = null;
  room.questionRolls = 0;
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
  room.questionDraft = null;
  room.questionRolls = 0;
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
  const definition = getGame(type);
  room.game = definition.create(now);

  sendRoomState(room);
  broadcast(room, roundStartPayload(room));

  definition.start(room, now);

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

function otherSlot(slot) {
  return slot === "a" ? "b" : "a";
}


function publishQuestion(room, question) {
  if (!room.lastResult) {
    return;
  }
  const winner = room.lastResult.winner;
  const loser = winner === "a" ? "b" : "a";
  room.lastQuestion = question.text;
  room.questionDraft = null;
  room.phase = "question";
  room.question = {
    round: room.round,
    winner,
    loser,
    tag: question.tag,
    text: question.text,
    sharp: Boolean(question.sharp),
    custom: Boolean(question.custom),
    answer: "",
    rejections: 0,
    swapUsed: false,
    swapRequested: false,
  };
  broadcast(room, {
    type: "question",
    ...room.question,
    scores: room.lastResult.scores,
  });
  sendRoomState(room);
}

function sendQuestionCandidate(room) {
  const winner = room.lastResult?.winner;
  if (!winner || !room.questionDraft) {
    return;
  }
  send(room.players[winner]?.socket, {
    type: "question_candidate",
    round: room.round,
    candidate: { ...room.questionDraft },
    rolls: room.questionRolls,
  });
}

function rollQuestionCandidate(room) {
  const question = pickQuestion(room);
  room.questionDraft = {
    tag: question.tag,
    text: question.text,
    sharp: Boolean(question.sharp),
  };
  room.lastQuestion = question.text;
  room.questionRolls += 1;
  return room.questionDraft;
}

function showQuestion(room) {
  if (room.phase !== "result" || !room.lastResult) {
    return;
  }
  const winner = room.lastResult.winner;
  const loser = winner === "a" ? "b" : "a";
  room.phase = "picking";
  room.question = null;
  room.questionRolls = 0;
  rollQuestionCandidate(room);
  broadcast(room, {
    type: "question_picking",
    round: room.round,
    winner,
    loser,
    scores: room.lastResult.scores,
    at: Date.now(),
  });
  sendQuestionCandidate(room);
  sendRoomState(room);
}

function handleGameInput(room, slot, message = {}) {
  if (room.phase !== "playing" || !room.game) {
    return;
  }
  const definition = getGame(room.game.type);
  if (definition) {
    definition.input(room, slot, message);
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
  room.sharpCooldown = 0;
  room.lastQuestion = null;
  room.lastResult = null;
  room.question = null;
  room.modeTimer = null;
  room.ready = { a: false, b: false };
  room.readyScheduled = false;
  room.pendingResult = null;
  room.nextMode = null;
  room.questionDraft = null;
  room.questionRolls = 0;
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
      sharpCooldown: 0,
      lastQuestion: null,
      lastResult: null,
      question: null,
      timers: new Set(),
      modeTimer: null,
      ready: { a: false, b: false },
      readyScheduled: false,
      pendingResult: null,
      nextMode: null,
      questionDraft: null,
      questionRolls: 0,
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
    broadcastVoicePresence(found.room);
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

  const isQuestionPicker =
    room.phase === "picking" &&
    room.lastResult?.winner === slot &&
    Boolean(room.questionDraft);

  if (message.type === "roll_question") {
    if (!isQuestionPicker) {
      return;
    }
    rollQuestionCandidate(room);
    sendQuestionCandidate(room);
    return;
  }

  if (message.type === "confirm_question") {
    if (!isQuestionPicker) {
      return;
    }
    publishQuestion(room, room.questionDraft);
    return;
  }

  if (message.type === "custom_question") {
    if (!isQuestionPicker) {
      return;
    }
    const text = String(message.text || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80);
    if (text.length < 2) {
      sendError(socket, "问题至少写两个字哦。");
      return;
    }
    publishQuestion(room, {
      tag: "自定义",
      text,
      sharp: false,
      custom: true,
    });
    return;
  }

  if (message.type === "request_swap") {
    if (room.phase !== "question" || !room.question) {
      return;
    }
    if (room.question.loser !== slot) {
      sendError(socket, "只有本题的答题者可以申请换题。");
      return;
    }
    if (room.question.swapUsed) {
      sendError(socket, "每一题最多只能申请换题一次。");
      return;
    }
    room.question.swapRequested = true;
    room.phase = "swap_requested";
    broadcast(room, {
      type: "swap_requested",
      round: room.round,
      winner: room.question.winner,
      loser: room.question.loser,
      tag: room.question.tag,
      text: room.question.text,
      sharp: Boolean(room.question.sharp),
    });
    sendRoomState(room);
    return;
  }

  if (message.type === "respond_swap") {
    if (room.phase !== "swap_requested" || !room.question) {
      return;
    }
    if (room.question.winner !== slot) {
      sendError(socket, "只有获胜方可以决定是否同意换题。");
      return;
    }
    const decision = message.decision;
    if (decision === "accept") {
      const previous = room.question;
      const next = pickQuestion(room);
      room.lastQuestion = next.text;
      room.question = {
        round: room.round,
        winner: previous.winner,
        loser: previous.loser,
        tag: next.tag,
        text: next.text,
        sharp: Boolean(next.sharp),
        answer: "",
        rejections: 0,
        swapUsed: true,
        swapRequested: false,
      };
      room.phase = "question";
      broadcast(room, {
        type: "question",
        ...room.question,
        swapped: true,
        scores: {
          a: room.players.a?.score || 0,
          b: room.players.b?.score || 0,
        },
      });
      sendRoomState(room);
      return;
    }
    if (decision === "deny") {
      room.question.swapRequested = false;
      room.question.swapUsed = true;
      room.phase = "question";
      broadcast(room, {
        type: "swap_denied",
        round: room.round,
        winner: room.question.winner,
        loser: room.question.loser,
        text: room.question.text,
        sharp: Boolean(room.question.sharp),
      });
      sendRoomState(room);
      return;
    }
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
    if (
      (room.phase !== "question" && room.phase !== "answer_submitted") ||
      !room.question
    ) {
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
        sharp: Boolean(room.question.sharp),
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
      answer: room.question.answer || "",
      method: room.question.answer ? "text" : "voice",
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

  if (requestPath === "/ice-config") {
    const body = JSON.stringify({ iceServers: ICE_SERVERS });
    response.writeHead(200, {
      ...SECURITY_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
      "Content-Length": Buffer.byteLength(body),
      "Cache-Control": "no-store",
    });
    response.end(request.method === "HEAD" ? undefined : body);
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
  console.log(`Between Us running at http://127.0.0.1:${listeningPort}`);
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
