// Only fields supported by PUT /api/users/me are included in a draft.
export function profileDraft(user) {
  return {
    display_name: user.display_name || '', bio: user.bio || '',
    self_assessed_level: user.self_assessed_level || '',
    language_preferences: user.language_preferences.length
      ? user.language_preferences.map(({ language_code, level }) => ({ language_code, level }))
      : [{ language_code: '', level: 'A1' }],
  };
}
export function profilePayload(draft) {
  return { ...draft, display_name: draft.display_name.trim(),
    self_assessed_level: draft.self_assessed_level || null,
    language_preferences: draft.language_preferences.filter(item => item.language_code).map(item => ({ ...item })),
  };
}
export function profileChanged(draft, user) {
  return JSON.stringify(profilePayload(draft)) !== JSON.stringify(profilePayload(profileDraft(user)));
}
export function safeReturnTo(value) {
  if (typeof value !== 'string' || /[\\#\s\u0000-\u001f]/.test(value)) return '/';
  const path = value.split('?')[0];
  return /^(?:\/(?:profile|my-learning|results|payments|learn|quizzes|progress|admin(?:\/(?:overview|payments))?|courses|recent-lessons|activity|leaderboard|notifications|sessions|change-email|plus)?|\/(?:courses|lessons|quizzes)\/\d+)$/.test(path) ? value : '/';
}
