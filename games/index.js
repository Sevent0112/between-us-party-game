"use strict";

const GAME_TYPES = [
  "reaction",
  "tap",
  "precision",
  "silent",
  "dice",
  "rps",
  "quiz",
  "coin",
  "memory",
  "odd",
  "blackjack",
  "mole",
  "tictactoe",
  "gomoku",
];

const games = new Map();
const MODES = {};

for (const type of GAME_TYPES) {
  const game = require(`./${type}`);
  games.set(type, game);
  MODES[type] = game.mode;
}

function initGames(context) {
  for (const game of games.values()) {
    game.init(context);
  }
}

function getGame(type) {
  return games.get(type);
}

module.exports = { GAME_TYPES, MODES, initGames, getGame };
