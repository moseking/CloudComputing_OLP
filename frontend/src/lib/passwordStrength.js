export function passwordStrength(password) {
  if (password.length < 8) return 'weak';
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^\w\s]/].filter(pattern => pattern.test(password)).length;
  return password.length >= 12 && classes >= 3 ? 'strong' : 'fair';
}
