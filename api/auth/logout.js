// /api/auth/logout.js
export default async function handler(req, res) {
  res.setHeader('Content-Type', 'text/html');
  res.setHeader('Cookie', 'pw_session=; Path=/; Max-Age=0; Secure; SameSite=Lax;');
  return res.status(200).end(`<html><body><script>window.location.href='/'</script></body></html>`);
}