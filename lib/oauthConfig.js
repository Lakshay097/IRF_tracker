export function getRedirectUri() {
  const base = process.env.APP_BASE_URL;
  if (!base) throw new Error('APP_BASE_URL is not set');
  return `${base.replace(/\/$/, '')}/api/auth/callback`;
}
