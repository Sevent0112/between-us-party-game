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

  finishRound(room, winner, detail, 1800);
}

function create(now) {
  const type = "tap";
return {
      type,
      startAt: now + 3000,
      endAt: now + 9000,
      live: false,
      counts: { a: 0, b: 0 },
      firstTapAt: { a: null, b: null },
      lastTapAt: { a: 0, b: 0 },
    };
}

function start(room, now) {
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
}

function serialize(game) {
return {
      type: game.type,
      startAt: game.startAt,
      endAt: game.endAt,
      live: game.live,
      counts: game.counts,
    };
}

function input(room, slot, message = {}) {
  const now = Date.now();
  const game = room.game;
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

module.exports = {
  mode: {
type: "tap",
    tag: "手速 · SPEED",
    title: "手速风暴",
    description: "倒计时结束后，在 6 秒内尽可能多地敲击。两边实时计数。",
    duration: "6 秒决战",
    rules: [
      "开局有 3 秒倒计时，倒计时结束、显示「开始」后才开始计分",
      "在 6 秒内尽可能多地按自己的按键或连续点击自己的操作区",
      "服务器只计算有效敲击，次数多的人获胜；次数相同则先敲第一下的人胜",
    ],
  },
  init,
  create,
  start,
  serialize,
  input,
};
