import React, { useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { t } from '../lib/i18n.js';
import { Empty, ErrorBox } from './UI.jsx';
import { AccentButtons, PronunciationAudio, useAccentPlayback } from './LessonPronunciation.jsx';

function Flashcard({ word, index, player }) {
  const [flipped, setFlipped] = useState(false);
  return (
    <article className="min-w-0 space-y-3 rounded-2xl border border-border bg-white p-3">
      <div className="relative flex min-h-48 items-center justify-center rounded-xl bg-orange-light/60 px-4 pt-4 pb-12 text-center">
        <div aria-live="polite" className="flex min-w-0 flex-col [overflow-wrap:anywhere]">
          <span className="mb-3 text-sm font-semibold text-primary-hover">
            {t(flipped ? 'Meaning & example' : 'Vocabulary')}
          </span>
          {flipped ? (
            <>
              <strong className="text-2xl text-navy">{word.meaning}</strong>
              {word.example && <span lang="en" className="mt-3 text-base italic leading-relaxed text-muted">{word.example}</span>}
            </>
          ) : (
            <>
              <strong lang="en" className="text-2xl text-navy">{word.term}</strong>
              {word.ipa && <span className="mt-2 text-base text-muted">{word.ipa}</span>}
            </>
          )}
        </div>
        <button
          type="button"
          aria-label={t('Lật thẻ {0}', [word.term])}
          aria-pressed={flipped}
          onClick={() => setFlipped((value) => !value)}
          className="absolute inset-0 flex w-full items-end justify-center rounded-xl border border-orange-100 p-3 text-center transition hover:border-primary focus-visible:ring-2 focus-visible:ring-primary"
        >
          <span className="flex items-center gap-1.5 text-sm text-muted">
            <RotateCcw size={14} aria-hidden="true" />{t('Lật thẻ')}
          </span>
        </button>
      </div>
      <AccentButtons text={word.term} item={index} player={player} />
    </article>
  );
}

export default function VocabularyFlashcards({ words, audio }) {
  const player = useAccentPlayback(audio);
  return (
    <section>
      <div className="mb-4">
        <h2 className="text-xl font-bold">{t('Vocabulary flashcards')}</h2>
        {words.length > 0 && <p className="mt-2 text-sm text-muted">{t('Lật thẻ để khám phá nghĩa và câu ví dụ.')}</p>}
      </div>
      {words.length ? (
        <>
          {audio.loading && <p role="status" className="mb-3 text-sm text-muted">{t('Đang tải audio…')}</p>}
          {audio.error && <div className="mb-3"><ErrorBox onRetry={audio.reload}>{t(audio.error)}</ErrorBox></div>}
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {words.map((word, index) => (
              <Flashcard key={`${word.term}-${index}`} word={word} index={index} player={player} />
            ))}
          </div>
          <PronunciationAudio playerRef={player.playerRef} />
        </>
      ) : <Empty compact>{t('Chưa có từ vựng cho bài học này.')}</Empty>}
    </section>
  );
}
