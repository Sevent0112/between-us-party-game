"use strict";
const COIN_FACES = { heads: "正面", tails: "反面" };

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

function create(now) {
  const type = "coin";
return {
      type,
      picks: { a: null, b: null },
      face: null,
      resolving: false,
      tieRounds: 0,
    };
}

function start(room, now) {
armCoinTimeout(room);
}

function serialize(game) {
return {
      type: game.type,
      locked: { a: Boolean(game.picks.a), b: Boolean(game.picks.b) },
      picks: game.resolving ? { ...game.picks } : { a: null, b: null },
      face: game.face,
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

module.exports = {
  mode: {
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
  init,
  create,
  start,
  serialize,
  input,
};
