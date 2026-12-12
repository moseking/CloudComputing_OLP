import React, { useEffect, useRef, useState } from 'react';
import { Volume2 } from 'lucide-react';
import { t } from '../lib/i18n.js';
import { normalizeAudioText, pauseOtherAudio } from '../lib/studyContent.js';
import { Button, ErrorBox, Select } from './UI.jsx';

const accents = [
  { id: 'uk', locale: 'en-GB', label: 'Anh–Anh' },
  { id: 'us', locale: 'en-US', label: 'Anh–Mỹ' },
];
const stopEvent = 'oelp:stop-lesson-pronunciation';

export function useAccentPlayback(audio) {
  const playerRef = useRef(null);
  const speechRef = useRef(null);
  const requestRef = useRef(null);
  const [failure, setFailure] = useState(null);

  function stop(player = playerRef.current) {
    requestRef.current = null;
    player?.pause();
    if (speechRef.current) {
      speechRef.current = null;
      window.speechSynthesis.cancel();
    }
  }

  useEffect(() => {
    const player = playerRef.current;
    window.speechSynthesis?.getVoices();
    const stopCurrent = () => stop(player);
    const stopForOtherAudio = (event) => {
      if (event.target !== player) stopCurrent();
    };
    document.addEventListener(stopEvent, stopCurrent);
    document.addEventListener('play', stopForOtherAudio, true);
    return () => {
      document.removeEventListener(stopEvent, stopCurrent);
      document.removeEventListener('play', stopForOtherAudio, true);
      stopCurrent();
    };
  }, []);

  async function listen(text, item, accent) {
    const player = playerRef.current;
    const synth = window.speechSynthesis;
    document.dispatchEvent(new Event(stopEvent));
    const request = {};
    requestRef.current = request;
    setFailure(null);

    const recording = audio.manifest?.byText?.[normalizeAudioText(text)]?.[accent.id];
    if (recording?.src) {
      player.src = recording.src;
      try {
        await player.play();
        return;
      } catch {
        if (requestRef.current !== request) return;
      }
    }

    const voice = synth?.getVoices().find((entry) =>
      entry.localService && entry.lang.toLowerCase() === accent.locale.toLowerCase(),
    );
    if (!voice || !window.SpeechSynthesisUtterance) {
      setFailure({ item, label: accent.label, unavailable: !recording?.src });
      return;
    }

    pauseOtherAudio(player);
    const utterance = new window.SpeechSynthesisUtterance(text);
    utterance.lang = accent.locale;
    utterance.voice = voice;
    speechRef.current = utterance;
    utterance.onend = () => {
      if (speechRef.current === utterance) speechRef.current = null;
    };
    utterance.onerror = () => {
      if (speechRef.current !== utterance) return;
      speechRef.current = null;
      setFailure({ item, label: accent.label, unavailable: false });
    };
    synth.speak(utterance);
  }

  function reset() {
    stop();
    setFailure(null);
  }

  return { playerRef, failure, loading: audio.loading, listen, reset };
}

export function PronunciationAudio({ playerRef }) {
  return <audio hidden ref={playerRef} preload="none" onPlay={(event) => pauseOtherAudio(event.currentTarget)} />;
}

export function AccentButtons({ text, item, player, sentence = false }) {
  const failure = player.failure?.item === item ? player.failure : null;
  const missing = sentence ? 'Chưa có giọng {0} cho câu này.' : 'Chưa có giọng {0} cho từ này.';
  return (
    <>
      <div className="flex flex-wrap gap-2">
        {accents.map((accent) => (
          <Button
            key={accent.id}
            type="button"
            variant="secondary"
            className={sentence ? 'px-3' : 'flex-1 px-3'}
            aria-label={sentence
              ? t('Nghe câu ví dụ bằng giọng {0}', [t(accent.label)])
              : t('Nghe {0} bằng giọng {1}', [text, t(accent.label)])}
            disabled={player.loading}
            onClick={() => player.listen(text, item, accent)}
          >
            <Volume2 size={16} aria-hidden="true" />{t(accent.label)}
          </Button>
        ))}
      </div>
      {failure && (
        <ErrorBox>{t(failure.unavailable ? missing : 'Không phát được giọng {0}. Bạn có thể thử lại.', [t(failure.label)])}</ErrorBox>
      )}
    </>
  );
}

export default function SentencePronunciation({ words, audio }) {
  const [index, setIndex] = useState('0');
  const player = useAccentPlayback(audio);
  const options = words.filter(({ example }) => example.trim());
  const selected = options[Number(index)] ? index : '0';
  const word = options[Number(selected)];
  if (!word) return null;

  return (
    <section className="mb-6 space-y-4 rounded-2xl border border-orange-100 bg-orange-light/40 p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-lg font-bold">
        <Volume2 size={19} className="text-primary-hover" aria-hidden="true" />
        {t('Luyện phát âm theo câu')}
      </h2>
      <p className="text-sm text-muted">{t('Nghe trọn câu ví dụ rồi đọc theo.')}</p>
      <div className="max-w-lg">
        <Select label={t('Từ muốn luyện phát âm')} value={selected} onChange={(event) => {
          player.reset();
          setIndex(event.target.value);
        }}>
          {options.map((entry, i) => <option key={`${entry.term}-${i}`} value={String(i)}>{entry.term} — {entry.meaning}</option>)}
        </Select>
      </div>
      <p lang="en" className="rounded-xl border border-border bg-white p-4 text-lg leading-relaxed [overflow-wrap:anywhere]">
        {word.example}
      </p>
      <AccentButtons text={word.example} item={selected} player={player} sentence />
      <PronunciationAudio playerRef={player.playerRef} />
    </section>
  );
}
