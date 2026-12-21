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

function create(now) {
  const type = "dice";
return {
      type,
      rolls: { a: null, b: null },
      rolling: { a: false, b: false },
      pending: { a: null, b: null },
      resolving: false,
      tieRounds: 0,
    };
}

function start(room, now) {
armDiceTimeout(room);
}

function serialize(game) {
return {
      type: game.type,
      rolls: game.rolls,
      rolling: game.rolling,
      resolving: game.resolving,
      tieRounds: game.tieRounds,
    };
}

function input(room, slot, message = {}) {
  const now = Date.now();
  const game = room.game;
startDiceRoll(room, slot, false);
    return;
}

module.exports = {
  mode: {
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
  init,
  create,
  start,
  serialize,
  input,
};
