import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  normalizeAudioText,
  parseSourceLine,
  parseStudyContent,
} from './studyContent.js';

test('existing plain lesson text stays intact', () => {
  assert.deepEqual(parseStudyContent('Hello!\nAn existing lesson.'), [
    { heading: '', body: 'Hello!\nAn existing lesson.', kind: 'text' },
  ]);
});
test('reading is separated from bilingual notes and reference URLs', () => {
  const result = parseStudyContent(
    'Introduction\n\n## Reading\nAn original text.\n\n## Nguồn tham khảo\nSource | https://example.org/path',
  );
  assert.equal(result[0].body, 'Introduction');
  assert.equal(result[1].kind, 'reading');
  assert.equal(result[1].body, 'An original text.');
  assert.equal(result[2].kind, 'sources');
});
test('audio matching ignores whitespace while preserving spoken wording', () => {
  assert.equal(
    normalizeAudioText(' Hello!\n My name is Mai.  '),
    'Hello! My name is Mai.',
  );
  assert.notEqual(
    normalizeAudioText('a changed passage'),
    normalizeAudioText('the original passage'),
  );
});
test('source renderer accepts HTTPS links and rejects unsafe schemes', () => {
  assert.deepEqual(parseSourceLine('Source | https://example.org/page'), {
    title: 'Source',
    url: 'https://example.org/page',
  });
  for (const line of [
    'Text only',
    'Click | javascript:alert(1)',
    'File | file:///private.txt',
    'Site | http://example.org',
  ])
    assert.equal(parseSourceLine(line), null);
});

test('demo words, examples and readings have intact UK and US files', () => {
  const readJson = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
  const content = '../../../services/course-service/app/';
  const legacy = Object.values(readJson(`${content}legacy_content_upgrade.json`).lessons);
  const current = readJson(`${content}learning_content.json`).lessons.map((row) => ({ theory: row[4], vocabulary: row[5] }));
  const { byText } = readJson('../../public/audio/learning/manifest.json');
  const texts = new Set();
  for (const { theory, vocabulary } of [...legacy, ...current]) {
    for (const { term, example } of vocabulary) {
      texts.add(normalizeAudioText(term));
      texts.add(normalizeAudioText(example));
    }
    for (const { kind, body } of parseStudyContent(theory)) {
      if (kind === 'reading') texts.add(normalizeAudioText(body));
    }
  }
  for (const text of texts) {
    for (const accent of ['uk', 'us']) {
      const track = byText[text]?.[accent];
      assert.ok(track?.src, `Missing ${accent} audio for ${text}`);
      const audio = readFileSync(new URL(`../../public${track.src}`, import.meta.url));
      assert.equal(audio.length, track.bytes, track.src);
      assert.equal(createHash('sha256').update(audio).digest('hex'), track.sha256, track.src);
    }
  }
});
