const assert = require("node:assert/strict");
const { WebSocket } = require("ws");

const url = "ws://127.0.0.1:4317";

function client(label) {
  const socket = new WebSocket(url);
  const inbox = [];
  const waiters = [];

  socket.on("message", (raw) => {
    const message = JSON.parse(raw.toString());
    const waiter = waiters.find((item) => item.match(message));
    if (waiter) {
      waiters.splice(waiters.indexOf(waiter), 1);
      clearTimeout(waiter.timer);
      waiter.resolve(message);
    } else {
      inbox.push(message);
    }
  });

  function waitFor(match, timeout = 20000) {
    const found = inbox.findIndex(match);
    if (found >= 0) {
      return Promise.resolve(inbox.splice(found, 1)[0]);
    }
    return new Promise((resolve, reject) => {
      const item = { match, resolve };
      item.timer = setTimeout(() => {
        waiters.splice(waiters.indexOf(item), 1);
        reject(new Error(`${label} timed out waiting for a message`));
      }, timeout);
      waiters.push(item);
    });
  }

  function send(message) {
    socket.send(JSON.stringify(message));
  }

  return {
    socket,
    open: () =>
      new Promise((resolve, reject) => {
        socket.once("open", resolve);
        socket.once("error", reject);
      }),
    waitFor,
    send,
  };
}

async function run() {
  const host = client("host");
  const guest = client("guest");
  await Promise.all([host.open(), guest.open()]);

  host.send({ type: "create_room", name: "房主" });
  const created = await host.waitFor((message) => message.type === "room_state");
  assert.equal(created.you, "a");
  assert.equal(created.players.b, null);
  assert.match(created.code, /^\d{6}$/);

  guest.send({ type: "join_room", name: "访客", code: created.code });
  const joined = await guest.waitFor(
    (message) =>
      message.type === "room_state" && message.players?.b?.name === "访客",
  );
  assert.equal(joined.you, "b");
  assert.equal(joined.players.a.name, "房主");

  guest.send({ type: "set_name", name: "新访客" });
  const renamed = await host.waitFor(
    (message) =>
      message.type === "room_state" && message.players?.b?.name === "新访客",
  );
  assert.equal(renamed.players.a.name, "房主");

  host.send({ type: "voice_ready" });
  guest.send({ type: "voice_ready" });
  const voicePresence = await host.waitFor(
    (message) =>
      message.type === "voice_presence" && message.voice.a && message.voice.b,
  );
  assert.deepEqual(voicePresence.voice, { a: true, b: true });

  guest.send({
    type: "voice_signal",
    payload: {
      kind: "offer",
      description: { type: "offer", sdp: "smoke-test" },
    },
  });
  const voiceSignal = await host.waitFor(
    (message) => message.type === "voice_signal",
  );
  assert.equal(voiceSignal.from, "b");
  assert.equal(voiceSignal.payload.description.sdp, "smoke-test");

  host.send({ type: "start_round" });
  const readyOne = await host.waitFor(
    (message) => message.type === "ready_state" && message.round === 1,
  );
  assert.deepEqual(readyOne.ready, { a: false, b: false });
  assert.ok(readyOne.mode?.title);
  assert.ok(Array.isArray(readyOne.mode.rules) && readyOne.mode.rules.length >= 2);
  host.send({ type: "player_ready" });
  guest.send({ type: "player_ready" });
  const round = await host.waitFor(
    (message) => message.type === "round_start",
  );
  assert.equal(round.round, 1);
  assert.equal(round.mode.type, readyOne.mode.type);
  assert.ok(round.mode.title);

  if (round.mode.type === "reaction") {
    await host.waitFor((message) => message.type === "reaction_signal");
    host.send({ type: "game_input" });
  }

  if (round.mode.type === "tictactoe") {
    let boardState = round.game;
    let done = false;
    for (let subRound = 0; subRound < 3 && !done; subRound += 1) {
      for (let ply = 0; ply < 9 && boardState.turn; ply += 1) {
        const cell = boardState.board.findIndex((value) => value === null);
        const actor = boardState.turn === "a" ? host : guest;
        actor.send({ type: "game_input", choice: cell });
        boardState = await host.waitFor(
          (message) =>
            message.type === "tic_state" && message.lastMove === cell,
          5000,
        );
        if (boardState.resolving) {
          break;
        }
      }
      if (boardState.winner) {
        done = true;
      } else if (boardState.draw) {
        if (boardState.draws >= 2) {
          done = true;
        } else {
          const reset = await host.waitFor(
            (message) => message.type === "tic_reset",
            6000,
          );
          boardState = {
            board: reset.board,
            turn: reset.turn,
            draws: reset.draws,
          };
        }
      }
    }
  }

  if (round.mode.type === "gomoku") {
    const first = round.game.firstPlayer;
    const second = first === "a" ? "b" : "a";
    const sequence = [
      [first, 55],
      [second, 66],
      [first, 56],
      [second, 67],
      [first, 57],
      [second, 68],
      [first, 58],
      [second, 69],
      [first, 59],
    ];
    for (const [slot, cell] of sequence) {
      const actor = slot === "a" ? host : guest;
      actor.send({ type: "game_input", choice: cell });
      await host.waitFor(
        (message) =>
          message.type === "gomoku_state" && message.lastMove === cell,
        5000,
      );
    }
  }

  if (round.mode.type === "odd") {
    let finished = false;
    for (let boardNo = 0; boardNo < 3 && !finished; boardNo += 1) {
      const board = await host.waitFor(
        (message) => message.type === "odd_board",
        9000,
      );
      const counts = new Map();
      for (const cell of board.cells) {
        counts.set(cell, (counts.get(cell) || 0) + 1);
      }
      const oddSymbol = [...counts.entries()].find(
        ([, count]) => count === 1,
      )?.[0];
      const oddIndex = board.cells.indexOf(oddSymbol);
      host.send({ type: "game_input", choice: oddIndex });
      const result = await host.waitFor(
        (message) => message.type === "odd_result",
        5000,
      );
      if (
        result.boardIndex >= board.maxBoards ||
        (result.winner && result.boardWins[result.winner] >= 2)
      ) {
        finished = true;
      }
    }
  }

  if (round.mode.type === "blackjack") {
    await host.waitFor(
      (message) =>
        message.type === "blackjack_state" && message.action === "deal",
      4000,
    );
    await guest.waitFor(
      (message) =>
        message.type === "blackjack_state" && message.action === "deal",
      4000,
    );
    host.send({ type: "game_input", action: "stand" });
    guest.send({ type: "game_input", action: "stand" });
  }

  const end = await host.waitFor(
    (message) => message.type === "game_end",
    40000,
  );
  assert.ok(end.winner === "a" || end.winner === "b");
  assert.ok(end.scores.a + end.scores.b >= 1);

  const winner = end.winner === "a" ? host : guest;
  const picking = await winner.waitFor(
    (message) => message.type === "question_picking",
    6000,
  );
  assert.ok(picking.winner === end.winner);
  const candidate = await winner.waitFor(
    (message) => message.type === "question_candidate",
    5000,
  );
  assert.ok(candidate.candidate.text);
  winner.send({ type: "confirm_question" });
  const question = await host.waitFor(
    (message) => message.type === "question",
    6000,
  );
  const loser = question.loser === "a" ? host : guest;
  loser.send({ type: "submit_answer", answer: "这是联机流程测试回答。" });
  const submitted = await guest.waitFor(
    (message) => message.type === "answer_submitted",
    5000,
  );
  assert.equal(submitted.answer, "这是联机流程测试回答。");

  winner.send({ type: "review_answer", decision: "accept" });
  const readyTwo = await host.waitFor(
    (message) => message.type === "ready_state" && message.round === 2,
    5000,
  );
  assert.deepEqual(readyTwo.ready, { a: false, b: false });
  assert.ok(readyTwo.mode?.rules?.length >= 2);
  host.send({ type: "player_ready" });
  guest.send({ type: "player_ready" });
  const nextRound = await host.waitFor(
    (message) => message.type === "round_start" && message.round === 2,
    5000,
  );
  assert.equal(nextRound.round, 2);
  assert.equal(nextRound.mode.type, readyTwo.mode.type);

  guest.send({ type: "leave_room" });
  const hostAfterLeave = await host.waitFor(
    (message) =>
      message.type === "room_state" &&
      message.players.b === null &&
      message.host === "a",
    5000,
  );
  assert.equal(hostAfterLeave.status, "waiting");

  host.socket.close();
  guest.socket.close();
  console.log("Multiplayer, game loop, and voice signaling smoke test passed.");
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
