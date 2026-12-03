const REQUEST_TIMEOUT = 8000;

let queue = Promise.resolve();

export function syncPlayer(player) {
  return enqueue('/api/players', {
    id: player.id,
    name: player.name,
  });
}

export function recordStageStart(player, stage) {
  return enqueue('/api/stages/start', {
    playerId: player.id,
    playerName: player.name,
    booth: stage.booth,
    title: stage.title,
    word: stage.word,
    game: stage.game,
    letters: stage.letters,
  });
}

export function recordStageGuess(player, stage, word) {
  return enqueue('/api/stages/guess', {
    playerId: player.id,
    playerName: player.name,
    booth: stage.booth,
    word,
  });
}

export function recordStageFinish(
  player,
  stage,
  { won, code = null, tries, foundWord = null },
) {
  return enqueue('/api/stages/finish', {
    playerId: player.id,
    playerName: player.name,
    booth: stage.booth,
    won,
    code,
    tries,
    foundWord,
  });
}

export function recordStageAbandon(player, stage) {
  return enqueue('/api/stages/abandon', {
    playerId: player.id,
    playerName: player.name,
    booth: stage.booth,
  });
}

function enqueue(pathname, payload) {
  queue = queue.then(() => post(pathname, payload)).catch(() => null);
  return queue;
}

async function post(pathname, payload) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT);

  try {
    const response = await fetch(pathname, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      credentials: 'same-origin',
      keepalive: true,
      signal: controller.signal,
    });

    if (!response.ok) {
      return null;
    }

    return await response.json();
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}
