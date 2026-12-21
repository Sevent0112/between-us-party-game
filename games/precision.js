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

function create(now) {
  const type = "precision";
return {
      type,
      startAt: now + 700,
      endAt: now + 6800,
      target: 28 + crypto.randomInt(48),
      locks: { a: null, b: null },
      lockTimes: { a: null, b: null },
    };
}

function start(room, now) {
scheduleRoom(
      room,
      () => finishPrecision(room),
      Math.max(0, room.game.endAt - now),
    );
}

function serialize(game) {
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

function input(room, slot, message = {}) {
  const now = Date.now();
  const game = room.game;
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

module.exports = {
  mode: {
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
  init,
  create,
  start,
  serialize,
  input,
};
