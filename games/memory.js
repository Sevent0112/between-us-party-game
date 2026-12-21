"use strict";
const crypto = require("node:crypto");
const MEMORY_SYMBOL_COUNT = 4;

let broadcast, send, scheduleRoom, clearModeTimer, finishRound, randomItem, parseChoice, otherSlot, serializeGame;
function init(ctx) {
  ({
    broadcast,
    send,
    scheduleRoom,
    clearModeTimer,
    finishRound,
    randomItem,
    parseChoice,
    otherSlot,
    serializeGame,
  } = ctx);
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
    game.clicks[slot].push(choice);
    broadcast(room, {
      type: "memory_progress",
      player: slot,
      progress: { ...game.progress },
      clicks: { a: [...game.clicks.a], b: [...game.clicks.b] },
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
  game.clicks[slot] = [];
  game.lockUntil[slot] = now + 800;
  broadcast(room, {
    type: "memory_wrong",
    player: slot,
    progress: { ...game.progress },
    clicks: { a: [...game.clicks.a], b: [...game.clicks.b] },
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

function create(now) {
  const type = "memory";
const length = 4 + crypto.randomInt(2);
    return {
      type,
      sequence: Array.from({ length }, () => crypto.randomInt(4)),
      length,
      inputOpen: false,
      progress: { a: 0, b: 0 },
      clicks: { a: [], b: [] },
      lockUntil: { a: 0, b: 0 },
      lastInputAt: { a: 0, b: 0 },
    };
}

function start(room, now) {
scheduleRoom(room, () => beginMemoryRound(room), 900);
}

function serialize(game) {
return {
      type: game.type,
      length: game.sequence.length,
      inputOpen: game.inputOpen,
      progress: game.progress,
      clicks: game.clicks,
    };
}

function input(room, slot, message = {}) {
  const now = Date.now();
  const game = room.game;
handleMemoryInput(room, slot, parseChoice(message.choice));
    return;
}

module.exports = {
  mode: {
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
  init,
  create,
  start,
  serialize,
  input,
};
