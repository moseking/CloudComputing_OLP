import React, { useId, useRef, useState } from 'react';
import { ArrowRight, Check, RotateCcw, X } from 'lucide-react';
import { getLocale, t } from '../lib/i18n.js';
import { buildVocabularyReview } from '../lib/vocabularyReview.js';
import { Button, Progress, cx } from './UI.jsx';

export default function LessonReview({ words }) {
  const [questions, setQuestions] = useState(() => buildVocabularyReview(words));
  const [index, setIndex] = useState(0);
  const [choice, setChoice] = useState('');
  const [checked, setChecked] = useState(false);
  const [score, setScore] = useState(0);
  const group = useId();
  const heading = useRef(null);
  const question = questions[index];
  const total = questions.length;
  const isBlank = question?.type === 'blank';
  const correct = choice === question?.answer;

  function check(event) {
    event.preventDefault();
    if (checked || !choice) return;
    setChecked(true);
    if (correct) setScore((value) => value + 1);
  }

  function next() {
    setIndex((value) => value + 1);
    setChoice('');
    setChecked(false);
    requestAnimationFrame(() => heading.current?.focus());
  }

  function restart() {
    setQuestions(buildVocabularyReview(words));
    setIndex(0);
    setScore(0);
    setChoice('');
    setChecked(false);
    requestAnimationFrame(() => heading.current?.focus());
  }

  if (!total) return null;
  return (
    <section className="mb-8 border-b border-border pb-8">
      <h2 className="mx-auto mb-4 max-w-3xl text-xl font-bold">{t('Ôn tập từ vựng')}</h2>
      <div className="mx-auto max-w-3xl rounded-2xl border border-border bg-slate-50/50 p-4 sm:p-6">
        {question ? (
          <>
            <div className="mb-6 space-y-2">
              <p className="text-sm font-semibold text-muted">{t('Câu {0}/{1}', [index + 1, total])}</p>
              <Progress value={100 * (index + Number(checked)) / total} label={t('Tiến độ ôn tập')} />
            </div>
            <form onSubmit={check}>
              <fieldset disabled={checked} className="min-w-0 space-y-4">
                <legend ref={heading} tabIndex={-1} className="mb-3 text-lg font-bold">
                  {t(isBlank ? 'Chọn từ để điền vào chỗ trống' : 'Chọn nghĩa đúng của từ')}
                </legend>
                {isBlank ? (
                  <>
                    <p lang="en" className="whitespace-pre-wrap text-lg leading-10 [overflow-wrap:anywhere]">
                      {question.before}
                      <span className="inline-block min-w-20 rounded-lg border-b-2 border-primary bg-orange-light px-2 text-center font-bold text-primary-hover">
                        {choice || <><span aria-hidden="true">…</span><span className="sr-only" lang={getLocale()}>{t('Chỗ trống')}</span></>}
                      </span>
                      {question.after}
                    </p>
                    <p className="text-sm text-muted">{t('Gợi ý nghĩa')} · {question.hint}</p>
                  </>
                ) : <p lang="en" className="text-2xl font-bold [overflow-wrap:anywhere]">{question.term}</p>}
                <div className={cx('gap-3', isBlank ? 'flex flex-wrap' : 'grid sm:grid-cols-2')}>
                  {question.options.map((option) => (
                    <label key={option} className={cx('relative min-w-0', !checked && 'cursor-pointer')}>
                      <input type="radio" name={group} checked={choice === option} onChange={() => setChoice(option)} className="peer sr-only" />
                      <span lang={isBlank ? 'en' : undefined} className={cx(
                        'flex min-h-11 min-w-0 items-center gap-2 rounded-xl border border-control-border bg-white px-4 py-2.5 text-base font-semibold [overflow-wrap:anywhere] peer-focus-visible:ring-2 peer-focus-visible:ring-primary peer-focus-visible:ring-offset-2',
                        !checked && 'hover:border-primary peer-checked:border-primary peer-checked:bg-orange-light',
                        checked && option === question.answer && 'border-emerald-600 bg-emerald-50 text-success',
                        checked && option === choice && !correct && 'border-red-500 bg-red-50 text-error',
                      )}>
                        {checked && option === question.answer && <Check size={16} className="shrink-0" aria-hidden="true" />}
                        {checked && option === choice && !correct && <X size={16} className="shrink-0" aria-hidden="true" />}
                        <span className="min-w-0">{option}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <div role="status" className="mt-4">
                {checked && (
                  <p className={cx('rounded-xl px-4 py-3 text-sm font-semibold', correct ? 'bg-emerald-50 text-success' : 'bg-red-50 text-error')}>
                    {t(correct ? 'Đúng rồi!' : 'Chưa đúng.')}
                    {!correct && <> {t('Đáp án đúng')} · <span lang={isBlank ? 'en' : undefined}>{question.answer}</span></>}
                  </p>
                )}
              </div>
              <Button type={checked ? 'button' : 'submit'} className="mt-4" disabled={!choice} onClick={checked ? next : undefined}>
                {t(checked ? (index + 1 === total ? 'Xem tổng kết' : 'Câu tiếp theo') : 'Kiểm tra đáp án')}
                {checked && <ArrowRight size={16} aria-hidden="true" />}
              </Button>
            </form>
          </>
        ) : (
          <>
            <h3 ref={heading} tabIndex={-1} className="text-lg font-bold">{t('Đã hoàn thành lượt ôn tập')}</h3>
            <p className="my-4 text-lg font-semibold">{t('Bạn trả lời đúng {0}/{1} câu.', [score, total])}</p>
            <Button type="button" onClick={restart}><RotateCcw size={16} aria-hidden="true" />{t('Ôn lại')}</Button>
          </>
        )}
      </div>
    </section>
  );
}
