export function nextTabIndex(key, current, count) {
  if (count < 1) return null;
  switch (key) {
    case 'ArrowLeft': return (current - 1 + count) % count;
    case 'ArrowRight': return (current + 1) % count;
    case 'Home': return 0;
    case 'End': return count - 1;
    default: return null;
  }
}
