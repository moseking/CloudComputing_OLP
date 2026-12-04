import { useEffect, useState } from 'react';
import { api, message } from '../api/client.js';

export default function useLessonActivity(lesson, course) {
  const [error, setError] = useState('');
  useEffect(() => {
    if (!lesson?.id || !lesson.title) return;
    let disposed = false;
    setError('');
    // One event per mounted lesson; metadata arrival/rerenders do not repeat it.
    const timer = setTimeout(() => api('/api/users/me/recent-lessons', { method: 'POST', body: { lesson_id: lesson.id, lesson_title: lesson.title, ...(lesson.course_id ? { course_id: lesson.course_id } : {}), ...(course?.title ? { course_title: course.title } : {}) } })
      .catch(error => { if (!disposed) setError(message(error)); }), 300);
    return () => { disposed = true; clearTimeout(timer); };
  }, [lesson?.id, course?.title]);
  useEffect(() => {
    if (!lesson?.id) return;
    let disposed = false, session = null, starting = false, ending = Promise.resolve();
    let lastInteraction = Date.now();
    const active = () => !disposed && document.visibilityState === 'visible' && document.hasFocus() && Date.now() - lastInteraction < 60000;
    const end = () => {
      const current = session; session = null;
      if (current) ending = api(`/api/users/me/learning-sessions/${current}/end`, { method: 'POST', keepalive: true }).catch(() => {});
    };
    const start = async () => {
      if (!active() || session || starting) return;
      starting = true;
      try {
        await ending;
        const data = await api('/api/users/me/learning-sessions', { method: 'POST', body: { lesson_id: lesson.id } });
        session = data.session_id;
        if (!active()) end();
      } catch (error) { if (!disposed) setError(message(error)); }
      finally { starting = false; }
    };
    const interaction = () => { lastInteraction = Date.now(); start(); };
    const visibility = () => { if (!active()) end(); else start(); };
    const heartbeat = setInterval(async () => {
      if (!active()) { end(); return; }
      if (!session) { start(); return; }
      try { await api(`/api/users/me/learning-sessions/${session}/heartbeat`, { method: 'POST' }); }
      catch (error) { if ([404,409].includes(error.status)) session = null; if (!disposed) setError(message(error)); }
    }, 15000);
    const events = ['pointerdown', 'keydown', 'scroll'];
    events.forEach(name => window.addEventListener(name, interaction, { passive: true }));
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('focus', interaction); window.addEventListener('blur', end); window.addEventListener('pagehide', end);
    start();
    return () => {
      disposed = true; clearInterval(heartbeat); end();
      events.forEach(name => window.removeEventListener(name, interaction));
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('focus', interaction); window.removeEventListener('blur', end); window.removeEventListener('pagehide', end);
    };
  }, [lesson?.id]);
  return error;
}
