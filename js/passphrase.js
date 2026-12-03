const ADJECTIVES = [
  'silver',
  'quiet',
  'golden',
  'gentle',
  'hidden',
  'amber',
  'distant',
  'velvet',
  'silent',
  'hollow',
  'bright',
  'ancient',
  'tender',
  'misty',
  'lucky',
  'brave',
];

const SINGULAR_NOUNS = [
  'river',
  'forest',
  'garden',
  'mountain',
  'lantern',
  'window',
  'meadow',
  'harbor',
  'island',
  'fire',
  'bridge',
  'valley',
  'cloud',
  'shadow',
  'stone',
  'flower',
];

const VERB_SINGULAR = [
  'glows',
  'flows',
  'waits',
  'sings',
  'sleeps',
  'rises',
  'falls',
  'drifts',
  'whispers',
  'shines',
  'wanders',
];

const ADVERBS = [
  'softly',
  'slowly',
  'quietly',
  'gently',
  'brightly',
  'endlessly',
  'calmly',
  'sweetly',
  'deeply',
  'lightly',
  'patiently',
  'warmly',
];

const PLURAL_NOUNS = [
  'rivers',
  'forests',
  'gardens',
  'mountains',
  'lanterns',
  'windows',
  'meadows',
  'harbors',
  'islands',
  'fires',
  'bridges',
  'valleys',
  'clouds',
  'shadows',
  'stones',
  'flowers',
];

const VERB_PLURAL = [
  'glow',
  'flow',
  'wait',
  'sing',
  'sleep',
  'rise',
  'fall',
  'drift',
  'whisper',
  'shine',
  'wander',
];

const PREPOSITIONS = [
  'beneath',
  'above',
  'beside',
  'beyond',
  'under',
  'near',
  'across',
  'through',
  'around',
  'behind',
  'within',
  'along',
];

const OBJECT_NOUNS = [
  'moonlight',
  'starlight',
  'morning',
  'evening',
  'water',
  'silence',
  'thunder',
  'firelight',
  'daylight',
  'shadow',
  'wonder',
  'memory',
];

export function createPassSentence(random = Math.random) {
  const pick = (values) => values[Math.floor(random() * values.length)];
  const adjective = pick(ADJECTIVES);
  const singular = pick(SINGULAR_NOUNS);
  const verbSingular = pick(VERB_SINGULAR);
  const adverb = pick(ADVERBS);
  const plural = pick(PLURAL_NOUNS);
  const verbPlural = pick(VERB_PLURAL);
  const preposition = pick(PREPOSITIONS);
  const object = pick(OBJECT_NOUNS);

  const templates = [
    ['The', adjective, singular, verbSingular, adverb],
    [adjective, plural, verbPlural, preposition, object],
    [plural, verbPlural, preposition, 'the', object],
    [adjective, singular, verbSingular, preposition, object],
    [plural, verbPlural, preposition, adjective, object],
  ];
  const words = templates[Math.floor(random() * templates.length)];

  return {
    words,
    text: words.join(' '),
  };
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
