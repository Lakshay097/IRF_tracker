// api/auth/logout.js

export default async function handler(req, res) {
  res.setHeader(
    'Set-Cookie',
    'pw_session=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=Lax'
  );
  return res.redirect('/');
}