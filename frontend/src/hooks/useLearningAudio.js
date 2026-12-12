import { useCallback, useEffect, useState } from 'react';

let manifestPromise;
function readManifest() {
  if (!manifestPromise) {
    manifestPromise = fetch('/audio/learning/manifest.json', { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error('Không tải được bộ audio.');
        const manifest = await response.json();
        if (!manifest?.byText) throw new Error('Không tải được bộ audio.');
        return manifest;
      })
      .finally(() => {
        manifestPromise = null;
      });
  }
  return manifestPromise;
}

export default function useLearningAudio(lessonId) {
  const [version, setVersion] = useState(0);
  const [state, setState] = useState({
    manifest: null,
    loading: true,
    error: '',
  });
  const reload = useCallback(() => {
    setVersion((value) => value + 1);
  }, []);
  useEffect(() => {
    let active = true;
    setState({ manifest: null, loading: true, error: '' });
    readManifest()
      .then((manifest) => {
        if (active) setState({ manifest, loading: false, error: '' });
      })
      .catch((error) => {
        if (active)
          setState({ manifest: null, loading: false, error: error.message });
      });
    return () => {
      active = false;
    };
  }, [lessonId, version]);
  return { ...state, reload };
}
