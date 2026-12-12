const QUESTIONS_PER_TYPE = 3;
const normalize = (value) => value.trim().replace(/\s+/g, ' ').normalize('NFC').toLowerCase();

function shuffle(items, random) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function splitExample(example, term) {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${escaped}(?![\\p{L}\\p{M}\\p{N}])`, 'giu');
  const [match, duplicate] = example.matchAll(pattern);
  if (!match || duplicate) return null;
  return { before: example.slice(0, match.index), after: example.slice(match.index + match[0].length), answer: match[0] };
}

export function buildVocabularyReview(words, random = Math.random) {
  const byTerm = new Map();
  for (const { term, meaning, example = '' } of words) {
    const termKey = normalize(term);
    const meaningKey = normalize(meaning);
    if (termKey && meaningKey && !byTerm.has(termKey)) {
      byTerm.set(termKey, { term: term.trim(), meaning: meaning.trim(), meaningKey, example: example.trim() });
    }
  }
  const vocabulary = shuffle([...byTerm.values()], random);
  const meanings = new Map(vocabulary.map(({ meaningKey, meaning }) => [meaningKey, meaning]));
  const blankQuestions = [];
  const usedForBlanks = new Set();

  for (const word of vocabulary) {
    if (blankQuestions.length === QUESTIONS_PER_TYPE) break;
    const parts = splitExample(word.example, word.term);
    if (!parts) continue;
    const otherWords = vocabulary.filter((other) => other.meaningKey !== word.meaningKey);
    const distractors = shuffle(otherWords, random).slice(0, 3).map((other) => other.term);
    if (!distractors.length) continue;
    blankQuestions.push({
      type: 'blank', term: word.term, hint: word.meaning, ...parts,
      options: shuffle([parts.answer, ...distractors], random),
    });
    usedForBlanks.add(word);
  }

  const meaningQuestions = [];
  if (meanings.size >= 4) {
    const targets = [...vocabulary.filter((word) => !usedForBlanks.has(word)), ...usedForBlanks];
    for (const word of targets.slice(0, QUESTIONS_PER_TYPE)) {
      const otherMeanings = [...meanings].filter(([key]) => key !== word.meaningKey).map(([, meaning]) => meaning);
      const distractors = shuffle(otherMeanings, random).slice(0, 3);
      meaningQuestions.push({
        type: 'meaning', term: word.term, answer: word.meaning,
        options: shuffle([word.meaning, ...distractors], random),
      });
    }
  }

  const questions = [];
  for (let i = 0; i < QUESTIONS_PER_TYPE; i++) {
    if (meaningQuestions[i]) questions.push(meaningQuestions[i]);
    if (blankQuestions[i]) questions.push(blankQuestions[i]);
  }
  return questions;
}
