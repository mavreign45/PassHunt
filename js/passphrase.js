const PASS_SENTENCES = [
  'the quiet river glows softly',
  'golden forests drift beneath moonlight',
  'rivers flow across the meadow',
  'a silver lantern waits silently',
  'the hidden garden sings softly',
  'bright islands rise above clouds',
  'the ancient bridge sleeps quietly',
  'gentle shadows dance through moonlight',
  'the lucky harbor shines brightly',
  'warm winds wander over islands',
  'the brave hunter follows starlight',
  'soft clouds drift beyond mountains',
  'the velvet sky glows brightly',
  'silent rivers run under bridges',
  'the distant fire burns brightly',
  'amber leaves fall beside water',
  'the misty valley echoes softly',
  'tender flowers bloom beside stones',
  'the hollow mountain holds memories',
  'golden lanterns glow near water',
  'the silent forest waits quietly',
  'bright stars shine above water',
  'the gentle rain falls softly',
  'brave hunters wander through shadows',
  'the amber moon rises slowly',
  'quiet gardens sleep beneath starlight',
  'the ancient stone remembers firelight',
  'distant thunder rolls across valleys',
];

const WORD_PATTERN = /^[a-z]{1,24}$/;

export function createPassSentence(random = Math.random) {
  const index = Math.max(
    0,
    Math.min(PASS_SENTENCES.length - 1, Math.floor(random() * PASS_SENTENCES.length)),
  );
  const words = PASS_SENTENCES[index].split(' ');

  return {
    words,
    text: words.join(' '),
  };
}

export function normalizePassPhrase(value) {
  if (!Array.isArray(value) || value.length !== 5) {
    return null;
  }

  const words = value.map((word) => String(word ?? '').trim().toLowerCase());

  if (!words.every((word) => WORD_PATTERN.test(word))) {
    return null;
  }

  return words;
}

export function sentenceFromWords(words) {
  const text = words.map((word) => String(word ?? '').toLowerCase()).join(' ');

  if (!text) {
    return '';
  }

  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}

export function sentenceMatches(sentenceWords, input) {
  const expected = sentenceWords.map((word) => word.toLowerCase()).sort();
  const actual = String(input ?? '')
    .toLowerCase()
    .match(/[a-z]+/g) ?? [];

  actual.sort();

  if (actual.length !== expected.length) {
    return false;
  }

  return expected.every((word, index) => word === actual[index]);
}
