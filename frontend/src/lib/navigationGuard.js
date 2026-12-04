let guard = null;
let permitted = null;
export function blockNavigation(check) {
  guard = check;
  return () => { if (guard === check) guard = null; };
}
export function mayNavigate(next) {
  if (next === permitted) { permitted = null; return true; }
  return !guard || guard(next) !== false;
}
export function permitNavigation(next) { permitted = next; }
