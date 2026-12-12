import { INITIAL_ROWS, LETTER_STATE, WORD_LENGTH } from './game.js';

const KEYBOARD_ROWS = [
  ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
  ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l'],
  ['enter', 'z', 'x', 'c', 'v', 'b', 'n', 'm', 'backspace'],
];

const LETTER_STATE_LABELS = {
  [LETTER_STATE.CORRECT]: 'correct spot',
  [LETTER_STATE.PRESENT]: 'wrong spot',
  [LETTER_STATE.ABSENT]: 'not in the word',
};

const BACKSPACE_ICON = `
  <svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M21 5H9.5a1 1 0 0 0-.7.3L3 12l5.8 6.7a1 1 0 0 0 .7.3H21a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1Z" />
    <path d="m12 9 6 6m0-6-6 6" />
  </svg>
`;

const PREFERS_REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export class WordleView {
  constructor({ onKey }) {
    this.onKey = onKey;
    this.board = document.querySelector('#board');
    this.boardScroll = document.querySelector('#board-scroll');
    this.keyboard = document.querySelector('#keyboard');
    this.toast = document.querySelector('#toast');
    this.toastTimer = null;
    this.rows = this.#createBoard();
    this.keys = this.#createKeyboard();

    this.keyboard.addEventListener('click', (event) => {
      const key = event.target.closest('.key');
      if (!key) {
        return;
      }

      if (event.detail > 0) {
        key.blur();
      }

      this.onKey(key.dataset.key);
    });
  }

  resetBoard() {
    while (this.rows.length > INITIAL_ROWS) {
      this.rows.pop().remove();
    }

    while (this.rows.length < INITIAL_ROWS) {
      this.rows.push(this.#createRow());
    }

    for (const row of this.rows) {
      row.hidden = false;
      row.classList.remove('is-shaking');

      for (const tile of row.children) {
        tile.textContent = '';
        tile.removeAttribute('data-state');
        tile.classList.remove('is-bouncing', 'is-pop');
        tile.style.removeProperty('animation-delay');
        tile.setAttribute('aria-label', 'Empty');
      }
    }

    if (this.boardScroll) {
      this.boardScroll.scrollTop = 0;
    }
  }

  resetKeyboard() {
    for (const key of this.keys) {
      key.removeAttribute('data-state');
    }
  }

  renderGuess(rowIndex, guess, popIndex = -1) {
    const row = this.#ensureRow(rowIndex);
    if (!row) {
      return;
    }

    [...row.children].forEach((tile, column) => {
      const letter = guess[column] ?? '';
      tile.textContent = letter.toUpperCase();
      tile.setAttribute('aria-label', letter ? letter.toUpperCase() : 'Empty');
    });

    if (popIndex >= 0) {
      this.#popTile(row.children[popIndex]);
    }
  }

  showGuess(rowIndex, word, result) {
    this.renderGuess(rowIndex, word);
    const row = this.rows[rowIndex];

    if (!row) {
      return;
    }

    [...row.children].forEach((tile, column) => {
      this.#setTileState(tile, result[column]);
    });
  }

  async revealGuess(rowIndex, word, result) {
    this.#ensureRow(rowIndex);
    const tiles = [...this.rows[rowIndex].children];

    tiles.forEach((tile, column) => {
      tile.textContent = word[column].toUpperCase();
    });

    if (PREFERS_REDUCED_MOTION) {
      tiles.forEach((tile, column) => this.#setTileState(tile, result[column]));
      return;
    }

    await Promise.all(
      tiles.map((tile, column) => this.#flipTile(tile, result[column], column * 300)),
    );
  }

  finishBoard(rowCount) {
    this.rows.forEach((row, index) => {
      row.hidden = index >= rowCount;
    });
  }

  playWinAnimation(rowIndex) {
    if (PREFERS_REDUCED_MOTION) {
      return;
    }

    this.#ensureRow(rowIndex);
    [...this.rows[rowIndex].children].forEach((tile, column) => {
      tile.style.animationDelay = `${column * 100}ms`;
      tile.classList.add('is-bouncing');
      tile.addEventListener(
        'animationend',
        () => {
          tile.classList.remove('is-bouncing');
          tile.style.removeProperty('animation-delay');
        },
        { once: true },
      );
    });
  }

  updateKeyboard(states) {
    for (const key of this.keys) {
      const state = states[key.dataset.key];

      if (state) {
        key.dataset.state = state;
      } else {
        key.removeAttribute('data-state');
      }
    }
  }

  shakeRow(rowIndex) {
    const row = this.#ensureRow(rowIndex);
    if (!row) {
      return;
    }

    row.classList.remove('is-shaking');
    void row.offsetWidth;
    row.classList.add('is-shaking');

    const handleAnimationEnd = (event) => {
      if (event.target !== row) {
        return;
      }

      row.classList.remove('is-shaking');
      row.removeEventListener('animationend', handleAnimationEnd);
    };

    row.addEventListener('animationend', handleAnimationEnd);
  }

  showToast(message, duration = 1300) {
    this.toast.textContent = message;
    this.toast.classList.add('is-visible');

    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toast.classList.remove('is-visible');
    }, duration);
  }

  #createBoard() {
    const rows = [];

    for (let rowIndex = 0; rowIndex < INITIAL_ROWS; rowIndex += 1) {
      rows.push(this.#createRow());
    }

    return rows;
  }

  #createRow() {
    const row = document.createElement('div');
    row.className = 'board__row';
    row.setAttribute('role', 'row');

    for (let column = 0; column < WORD_LENGTH; column += 1) {
      const tile = document.createElement('div');
      tile.className = 'tile';
      tile.setAttribute('role', 'gridcell');
      tile.setAttribute('aria-label', 'Empty');
      row.append(tile);
    }

    this.board.append(row);
    return row;
  }

  #ensureRow(rowIndex) {
    while (this.rows.length <= rowIndex) {
      const row = this.#createRow();
      this.rows.push(row);

      if (this.boardScroll) {
        this.boardScroll.scrollTop = this.boardScroll.scrollHeight;
      }
    }

    return this.rows[rowIndex];
  }

  #createKeyboard() {
    const keys = [];

    for (const rowKeys of KEYBOARD_ROWS) {
      const row = document.createElement('div');
      row.className = 'keyboard__row';

      for (const key of rowKeys) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'key';
        button.dataset.key = key;

        if (key === 'enter' || key === 'backspace') {
          button.classList.add('key--wide');
        }

        if (key === 'backspace') {
          button.innerHTML = BACKSPACE_ICON;
          button.setAttribute('aria-label', 'Backspace');
        } else if (key === 'enter') {
          button.textContent = key;
          button.setAttribute('aria-label', 'Submit guess');
        } else {
          button.textContent = key;
        }

        row.append(button);
        keys.push(button);
      }

      this.keyboard.append(row);
    }

    return keys;
  }

  #popTile(tile) {
    if (PREFERS_REDUCED_MOTION) {
      return;
    }

    tile.classList.remove('is-pop');
    void tile.offsetWidth;
    tile.classList.add('is-pop');
    tile.addEventListener('animationend', () => tile.classList.remove('is-pop'), { once: true });
  }

  #setTileState(tile, state) {
    tile.dataset.state = state;
    tile.setAttribute('aria-label', `${tile.textContent}, ${LETTER_STATE_LABELS[state]}`);
  }

  #flipTile(tile, state, delay) {
    return new Promise((resolve) => {
      const flipOut = tile.animate(
        [{ transform: 'rotateX(0deg)' }, { transform: 'rotateX(-90deg)' }],
        {
          duration: 250,
          delay,
          easing: 'ease-in',
          fill: 'both',
        },
      );

      flipOut.onfinish = () => {
        this.#setTileState(tile, state);

        const flipIn = tile.animate(
          [{ transform: 'rotateX(90deg)' }, { transform: 'rotateX(0deg)' }],
          {
            duration: 250,
            easing: 'ease-out',
            fill: 'both',
          },
        );

        flipIn.onfinish = () => {
          flipOut.cancel();
          flipIn.cancel();
          resolve();
        };
      };
    });
  }
}
