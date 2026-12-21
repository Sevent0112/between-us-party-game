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

function create(now) {
  const type = "reaction";
return {
      type,
      signalAt: now + 1600 + crypto.randomInt(2300),
      live: false,
    };
}

function start(room, now) {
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
}

function serialize(game) {
return {
      type: game.type,
      signalAt: game.signalAt,
      live: game.live,
    };
}

function input(room, slot, message = {}) {
  const now = Date.now();
  const game = room.game;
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

module.exports = {
  mode: {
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
  init,
  create,
  start,
  serialize,
  input,
};
