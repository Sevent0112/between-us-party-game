"use strict";
const crypto = require("node:crypto");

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
  const lifetime = 950;
  const until = Math.min(now + lifetime, game.endAt);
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
    lifetime,
  );
  const gap = 140 + crypto.randomInt(120);
  scheduleRoom(room, () => spawnMole(room), lifetime + gap);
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
    send(room.players[slot]?.socket, {
      type: "mole_miss",
      hole: choice,
      at: now,
    });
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

function create(now) {
  const type = "mole";
return {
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
}

function start(room, now) {
scheduleRoom(
      room,
      () => beginMoleRound(room),
      Math.max(0, room.game.startAt - now),
    );
}

function serialize(game) {
return {
      type: game.type,
      startAt: game.startAt,
      endAt: game.endAt,
      live: game.live,
      hits: game.hits,
      active: game.active,
    };
}

function input(room, slot, message = {}) {
  const now = Date.now();
  const game = room.game;
handleMoleInput(room, slot, parseChoice(message.choice));
    return;
}

module.exports = {
  mode: {
type: "mole",
    tag: "反应 · WHACK",
    title: "打地鼠",
    description: "地鼠从九个洞口随机冒出，八秒内点中更多地鼠的人获胜。位置和时间由服务器统一生成。",
    duration: "8 秒乱打",
    rules: [
      "开局有约 2 秒倒计时，随后进入 8 秒打地鼠时间，地鼠会随机从 3×3 共 9 个洞口冒出",
      "看准后点击自己屏幕上冒头的洞口，每只地鼠会停留约 0.95 秒，两个人各自计分",
      "同一只地鼠每人都能敲中一次、各得 1 分；时间结束时敲中更多只地鼠的人获胜，同分按手气判定",
    ],
  },
  init,
  create,
  start,
  serialize,
  input,
};
