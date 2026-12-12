import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildVocabularyReview } from './vocabularyReview.js';

const read = (name) => JSON.parse(readFileSync(new URL(
  `../../../services/course-service/app/${name}`, import.meta.url,
), 'utf-8'));

test('each seeded lesson has both review types with three questions and no repeated targets', () => {
  const legacy = Object.values(read('legacy_content_upgrade.json').lessons).map((lesson) => lesson.vocabulary);
  const current = read('learning_content.json').lessons.map((lesson) => lesson[5]);
  for (const vocabulary of [...legacy, ...current]) {
    const review = buildVocabularyReview(vocabulary, () => 0.4);
    assert.deepEqual(review.map(({ type }) => type), ['meaning', 'blank', 'meaning', 'blank', 'meaning', 'blank']);
    assert.equal(new Set(review.map(({ term }) => term)).size, 6);
    for (const question of review) {
      const original = vocabulary.find(({ term }) => term === question.term);
      assert.equal(question.options.length, 4);
      assert.equal(new Set(question.options).size, 4);
      assert.ok(question.options.includes(question.answer));
      if (question.type === 'meaning') assert.equal(question.answer, original.meaning);
      else assert.equal(question.before + question.answer + question.after, original.example);
    }
  }
});

test('partial vocabulary skips ambiguous blanks and avoids padding four-choice questions', () => {
  const vocabulary = [
    { term: 'cat', meaning: 'mèo', example: 'That slogan is catchy.' },
    { term: 'red', meaning: 'đỏ', example: 'Red on red is hard to see.' },
    { term: 'c++', meaning: 'ngôn ngữ C++', example: 'C++ has many uses.' },
    { term: 'C++', meaning: 'ngôn ngữ C++', example: 'I study C++.' },
  ];
  assert.deepEqual(buildVocabularyReview([], () => 0.4), []);
  const review = buildVocabularyReview(vocabulary, () => 0.4);
  assert.equal(review.length, 1);
  assert.equal(review[0].type, 'blank');
  assert.equal(review[0].answer, 'C++');
  assert.equal(new Set(review[0].options.map((option) => option.toLowerCase())).size, 3);
});
