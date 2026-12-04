import { useEffect, useRef, useState } from 'react';
import { mayNavigate } from '../lib/navigationGuard.js';

export default function useHashRoute() {
  const [location, setLocation] = useState(window.location.hash.slice(1) || '/');
  const accepted = useRef(location);
  useEffect(() => {
    const change = () => {
      const next = window.location.hash.slice(1) || '/';
      if (next === accepted.current) return;
      if (!mayNavigate(next)) {
        window.history.replaceState(null, '', '#' + accepted.current);
        return;
      }
      accepted.current = next;
      setLocation(next);
      window.scrollTo({ top: 0, behavior: 'instant' });
    };
    window.addEventListener('hashchange', change);
    return () => window.removeEventListener('hashchange', change);
  }, []);
  const [path, search = ''] = location.split('?');
  return { location, path, query: new URLSearchParams(search) };
}
