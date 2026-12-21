"use strict";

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

function finishSilent(room) {
  if (room.phase !== "playing" || room.game?.type !== "silent") {
    return;
  }
  const game = room.game;
  if (game.resolving) {
    return;
  }
  game.resolving = true;
  const a = game.picks.a === null ? 15000 : game.picks.a;
  const b = game.picks.b === null ? 15000 : game.picks.b;
  const distanceA = Math.abs(a - 10000);
  const distanceB = Math.abs(b - 10000);
  const seconds = (ms) => (ms / 1000).toFixed(1).replace(/\.0$/, "");
  let winner;
  let detail;
  if (distanceA < distanceB) {
    winner = "a";
    detail = `${seconds(a)} 秒 对 ${seconds(b)} 秒，${room.players.a.name} 离十秒更近。`;
  } else if (distanceB < distanceA) {
    winner = "b";
    detail = `${seconds(b)} 秒 对 ${seconds(a)} 秒，${room.players.b.name} 离十秒更近。`;
  } else {
    winner = randomItem(["a", "b"]);
    detail = `两人都按在了 ${seconds(a)} 秒，距离完全相同，按手气判定。`;
  }
  broadcast(room, {
    type: "silent_result",
    picks: { a, b },
    distances: { a: distanceA, b: distanceB },
    winner,
  });
  finishRound(room, winner, detail, 2200);
}

function create(now) {
  const type = "silent";
return {
      type,
      startAt: now + 900,
      endAt: now + 15900,
      picks: { a: null, b: null },
      resolving: false,
    };
}

function start(room, now) {
scheduleRoom(
      room,
      () => finishSilent(room),
      Math.max(0, room.game.endAt - now),
    );
}

function serialize(game) {
return {
      type: game.type,
      startAt: game.startAt,
      endAt: game.endAt,
      picked: { a: game.picks.a !== null, b: game.picks.b !== null },
      resolving: game.resolving,
    };
}

function input(room, slot, message = {}) {
  const now = Date.now();
  const game = room.game;
if (game.resolving || game.picks[slot] !== null) {
      return;
    }
    if (now < game.startAt) {
      finishRound(
        room,
        slot === "a" ? "b" : "a",
        `${room.players[slot].name} 抢在开始前按下了按钮。`,
        1700,
      );
      return;
    }
    game.picks[slot] = Math.min(now - game.startAt, 15000);
    broadcast(room, {
      type: "silent_picked",
      player: slot,
      picked: { a: game.picks.a !== null, b: game.picks.b !== null },
    });
    if (game.picks.a !== null && game.picks.b !== null) {
      finishSilent(room);
    }
    return;
}

module.exports = {
  mode: {
type: "silent",
    tag: "时机 · SILENT TEN",
    title: "静默十秒",
    description: "看不见的十秒倒计时，凭感觉在正好十秒时按下按钮。谁离十秒更近，谁就获胜。",
    duration: "十秒一按",
    rules: [
      "「开始」亮起后计时悄悄开始，画面不会显示任何倒计时",
      "凭自己的感觉，在觉得正好过去 10 秒时按下自己的按键（A 或 L）或点击自己的操作区",
      "每人只有一次机会；双方都按下后揭晓各自用时，离 10 秒更近的人获胜；15 秒内没按会按 15 秒计算",
    ],
  },
  init,
  create,
  start,
  serialize,
  input,
};
