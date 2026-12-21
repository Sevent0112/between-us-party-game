"use strict";
const crypto = require("node:crypto");
const CARD_SUITS = ["♠", "♥", "♣", "♦"];
const CARD_RANKS = [
  "A",
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  "10",
  "J",
  "Q",
  "K",
];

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

function createShuffledDeck() {
  const deck = [];
  for (const suit of CARD_SUITS) {
    for (const rank of CARD_RANKS) {
      deck.push({ rank, suit });
    }
  }
  for (let index = deck.length - 1; index > 0; index -= 1) {
    const swap = crypto.randomInt(index + 1);
    [deck[index], deck[swap]] = [deck[swap], deck[index]];
  }
  return deck;
}

function handValue(cards) {
  let total = 0;
  let aces = 0;
  for (const card of cards) {
    if (card.rank === "A") {
      aces += 1;
      total += 11;
    } else if (["J", "Q", "K"].includes(card.rank)) {
      total += 10;
    } else {
      total += Number(card.rank);
    }
  }
  while (total > 21 && aces > 0) {
    total -= 10;
    aces -= 1;
  }
  return total;
}

function blackjackSnapshot(room, slot) {
  const game = room.game;
  const other = slot === "a" ? "b" : "a";
  const revealed = game.revealed;
  return {
    type: "blackjack_state",
    serverTime: Date.now(),
    you: slot,
    hand: [...game.hands[slot]],
    total: handValue(game.hands[slot]),
    opponentCount: game.hands[other].length,
    opponentCards: revealed ? [...game.hands[other]] : null,
    opponentTotal: revealed ? handValue(game.hands[other]) : null,
    stand: game.stand[slot],
    opponentStand: game.stand[other] && !game.bust[other],
    bust: game.bust[slot],
    // A bust stays private to its owner until showdown.
    opponentBust: revealed ? game.bust[other] : false,
    revealed,
    resolving: game.resolving,
    canAct:
      game.started &&
      !revealed &&
      !game.resolving &&
      !game.stand[slot] &&
      !game.bust[slot],
  };
}

function sendBlackjackState(
  room,
  slot,
  socket = room.players[slot]?.socket,
  extra = {},
) {
  if (room.game?.type !== "blackjack" || !socket) {
    return;
  }
  send(socket, { ...blackjackSnapshot(room, slot), ...extra });
}

function scheduleBlackjackResolve(room, delay) {
  if (room.phase !== "playing" || room.game?.type !== "blackjack") {
    return;
  }
  clearModeTimer(room);
  room.modeTimer = scheduleRoom(
    room,
    () => {
      room.modeTimer = null;
      resolveBlackjack(room);
    },
    delay,
  );
}

function dealBlackjack(room) {
  const game = room.game;
  if (room.phase !== "playing" || game?.type !== "blackjack") {
    return;
  }
  game.started = true;
  for (const slot of ["a", "b"]) {
    game.hands[slot] = [game.deck.pop(), game.deck.pop()];
    game.stand[slot] = false;
    game.bust[slot] = false;
  }
  for (const slot of ["a", "b"]) {
    sendBlackjackState(room, slot, undefined, { action: "deal" });
  }
  clearModeTimer(room);
  room.modeTimer = scheduleRoom(
    room,
    () => {
      room.modeTimer = null;
      if (
        room.phase !== "playing" ||
        room.game?.type !== "blackjack" ||
        game.revealed ||
        game.resolving
      ) {
        return;
      }
      for (const slot of ["a", "b"]) {
        if (!game.stand[slot] && !game.bust[slot]) {
          game.stand[slot] = true;
        }
      }
      for (const slot of ["a", "b"]) {
        sendBlackjackState(room, slot, undefined, { autoStand: true });
      }
      scheduleBlackjackResolve(room, 400);
    },
    12000,
  );
}

function resolveBlackjack(room) {
  const game = room.game;
  if (
    room.phase !== "playing" ||
    game?.type !== "blackjack" ||
    !game.started ||
    game.revealed ||
    game.resolving
  ) {
    return;
  }
  if (
    !(game.stand.a || game.bust.a) ||
    !(game.stand.b || game.bust.b)
  ) {
    return;
  }
  clearModeTimer(room);
  game.resolving = true;
  game.revealed = true;
  const totals = {
    a: handValue(game.hands.a),
    b: handValue(game.hands.b),
  };
  if (game.bust.a && game.bust.b) {
    for (const slot of ["a", "b"]) {
      sendBlackjackState(room, slot, undefined, { reveal: true });
    }
    broadcast(room, {
      type: "blackjack_result",
      draw: true,
      hands: { a: [...game.hands.a], b: [...game.hands.b] },
      totals,
      bust: { ...game.bust },
      winner: null,
      detail: `双方都爆牌了（${totals.a} : ${totals.b}），平局，重新发牌再来一轮。`,
      at: Date.now(),
    });
    room.modeTimer = scheduleRoom(
      room,
      () => {
        room.modeTimer = null;
        if (room.phase !== "playing" || room.game?.type !== "blackjack") {
          return;
        }
        game.hands = { a: [], b: [] };
        game.stand = { a: false, b: false };
        game.bust = { a: false, b: false };
        game.revealed = false;
        game.resolving = false;
        game.started = false;
        dealBlackjack(room);
      },
      1800,
    );
    return;
  }
  let winner;
  let detail;
  if (game.bust.a) {
    winner = "b";
    detail = `${room.players.a.name} 爆牌（${totals.a} 点），${room.players.b.name} 以 ${totals.b} 点获胜。`;
  } else if (game.bust.b) {
    winner = "a";
    detail = `${room.players.b.name} 爆牌（${totals.b} 点），${room.players.a.name} 以 ${totals.a} 点获胜。`;
  } else if (totals.a === totals.b) {
    winner = randomItem(["a", "b"]);
    detail = `双方都是 ${totals.a} 点，平分秋色，按手气判定。`;
  } else {
    winner = totals.a > totals.b ? "a" : "b";
    detail = `${room.players.a.name} ${totals.a} 点，${room.players.b.name} ${totals.b} 点，${room.players[winner].name} 更接近 21 点。`;
  }
  for (const slot of ["a", "b"]) {
    sendBlackjackState(room, slot, undefined, { reveal: true });
  }
  broadcast(room, {
    type: "blackjack_result",
    hands: { a: [...game.hands.a], b: [...game.hands.b] },
    totals,
    bust: { ...game.bust },
    winner,
    detail,
    at: Date.now(),
  });
  room.modeTimer = scheduleRoom(
    room,
    () => {
      room.modeTimer = null;
      finishRound(room, winner, detail);
    },
    2300,
  );
}

function handleBlackjackAction(room, slot, action) {
  const game = room.game;
  if (
    !game.started ||
    game.revealed ||
    game.resolving ||
    game.bust[slot] ||
    game.stand[slot]
  ) {
    return;
  }
  if (action === "hit") {
    if (!game.deck.length) {
      return;
    }
    clearModeTimer(room);
    const card = game.deck.pop();
    game.hands[slot].push(card);
    const total = handValue(game.hands[slot]);
    const busted = total > 21;
    if (busted) {
      game.bust[slot] = true;
    }
    if (busted || game.hands[slot].length >= 5) {
      game.stand[slot] = true;
    }
    for (const target of ["a", "b"]) {
      sendBlackjackState(room, target, undefined, {
        action: "hit",
        player: slot,
        busted,
      });
    }
  } else if (action === "stand") {
    clearModeTimer(room);
    game.stand[slot] = true;
    for (const target of ["a", "b"]) {
      sendBlackjackState(room, target, undefined, {
        action: "stand",
        player: slot,
      });
    }
  } else {
    return;
  }
  if (
    (game.stand.a || game.bust.a) &&
    (game.stand.b || game.bust.b)
  ) {
    scheduleBlackjackResolve(room, 950);
  } else {
    // Keep the slow player on the clock for the remainder of the round.
    room.modeTimer = scheduleRoom(
      room,
      () => {
        room.modeTimer = null;
        if (
          room.phase !== "playing" ||
          room.game?.type !== "blackjack" ||
          game.revealed ||
          game.resolving
        ) {
          return;
        }
        for (const target of ["a", "b"]) {
          if (!game.stand[target] && !game.bust[target]) {
            game.stand[target] = true;
          }
        }
        for (const target of ["a", "b"]) {
          sendBlackjackState(room, target, undefined, { autoStand: true });
        }
        scheduleBlackjackResolve(room, 400);
      },
      9000,
    );
  }
}

function create(now) {
  const type = "blackjack";
return {
      type,
      deck: createShuffledDeck(),
      hands: { a: [], b: [] },
      stand: { a: false, b: false },
      bust: { a: false, b: false },
      started: false,
      revealed: false,
      resolving: false,
    };
}

function start(room, now) {
scheduleRoom(room, () => dealBlackjack(room), 700);
}

function serialize(game) {
// Hands are private; personalized state is sent by sendBlackjackState.
    return {
      type: game.type,
      started: game.started,
      revealed: game.revealed,
    };
}

function input(room, slot, message = {}) {
  const now = Date.now();
  const game = room.game;
handleBlackjackAction(room, slot, message.action);
    return;
}

module.exports = {
  mode: {
type: "blackjack",
    tag: "策略 · 21",
    title: "21 点对决",
    description: "各拿两张牌，选择要牌或停牌，让手牌尽量接近 21 点而不爆牌。双方停牌后点数大的人获胜。",
    duration: "约 10 秒",
    rules: [
      "每人先拿两张牌，只看得到自己的手牌和对方的牌数；目标是让点数尽量接近 21 点",
      "轮到你时选择「要牌」（按 H）继续拿一张，或「停牌」（按空格）结束；最多拿到 5 张牌",
      "超过 21 点立即爆牌，但对方看不到你爆牌，只有摊牌时才会公开；双方都停牌或爆牌后同时摊牌，没爆牌且点数大的人获胜；同点按手气判定；两人都爆牌算平局，自动重新发牌再来一轮；12 秒未操作会自动停牌",
    ],
  },
  init,
  create,
  start,
  serialize,
  input,
  sendPrivateState(room, slot, socket) {
    sendBlackjackState(room, slot, socket);
  },
};
