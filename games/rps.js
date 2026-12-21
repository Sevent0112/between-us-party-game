"use strict";
const RPS_CHOICES = { rock: "石头", scissors: "剪刀", paper: "布" };
const RPS_BEATS = { rock: "scissors", scissors: "paper", paper: "rock" };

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

function create(now) {
  const type = "rps";
return {
      type,
      picks: { a: null, b: null },
      resolving: false,
      tieRounds: 0,
    };
}

function start(room, now) {
armRpsTimeout(room);
}

function serialize(game) {
return {
      type: game.type,
      locked: { a: Boolean(game.picks.a), b: Boolean(game.picks.b) },
      // Choices stay hidden until both players have committed.
      picks: game.resolving ? { ...game.picks } : { a: null, b: null },
      resolving: game.resolving,
      tieRounds: game.tieRounds,
    };
}

function input(room, slot, message = {}) {
  const now = Date.now();
  const game = room.game;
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

module.exports = {
  mode: {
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
  init,
  create,
  start,
  serialize,
  input,
};
