import { normalizeSamlReturnTo } from '@/utils/auth/samlTransactionStore'

// Independent of the application shell so a broken dashboard or expired session
// cannot trigger another automatic login while displaying recovery instructions.
export function GET(request) {
  const params = new URL(request.url).searchParams
  const kind = params.get('kind')
  const reference = params.get('ref') || ''
  const returnTo = normalizeSamlReturnTo(params.get('returnTo'))
  const retry = '/api/auth/sso/saml2/login' + (returnTo ? '?' + new URLSearchParams({ returnTo }) : '')
  const message = kind === 'unavailable'
    ? 'A service needed to sign you in is temporarily unavailable. Wait a minute before trying again.'
    : kind === 'institution'
      ? 'Your institution could not confirm this session. Try signing in again or contact support if this continues.'
      : 'This sign-in attempt is invalid, expired or already used. Start a new sign-in to continue.'
  return new Response(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sign-in interrupted | DecentraLabs</title>
<style>
body{background:#f5f6fa;color:#172135;font:1rem/1.6 system-ui,sans-serif;margin:0;padding:12vh 1rem}
main{max-width:31rem;margin:auto;background:white;border-radius:1rem;padding:clamp(1.4rem,5vw,3rem);box-shadow:0 6px 26px #15223812}
h1{font-size:1.55rem;line-height:1.25}a,strong{color:#59467c}
nav{display:flex;align-items:center;gap:1.25rem;flex-wrap:wrap;margin-top:1.5rem}
nav a:first-child{background:#68548a;color:white;padding:.65rem 1rem;border-radius:.45rem;text-decoration:none}
small{display:block;color:#475569;margin-top:2rem;overflow-wrap:anywhere}
</style></head>
<body><main><strong>DecentraLabs</strong><h1>We couldn’t complete your sign-in</h1>
<p>${message}</p><nav><a href="${retry}">Sign in again</a><a href="/">Browse the Marketplace</a></nav>
${/^[0-9a-f-]{36}$/.test(reference) ? '<small>Support reference<br>' + reference + '</small>' : ''}
</main></body></html>`, { headers: {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Robots-Tag': 'noindex, nofollow',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
  } })
}
