/** @jest-environment node */
import { GET } from '../route'

test('offers a new login and keeps a safe return path without reposting an assertion', async () => {
  const params = new URLSearchParams({
    kind: 'unavailable', returnTo: '/lab/4?test=1&mode=two', ref: '<script>private</script>',
  })
  const response = GET(new Request('https://market.example/api/auth/sso/saml2/recovery?' + params))
  expect(response.headers.get('cache-control')).toBe('no-store')
  const html = await response.text()
  expect(html).toContain('/api/auth/sso/saml2/login?returnTo=%2Flab%2F4%3Ftest%3D1%26mode%3Dtwo')
  expect(html).not.toMatch(/script|private|SAMLResponse|RelayState|<form/)
})

test('drops unsafe navigation and never reflects custom error messages', async () => {
  const response = GET(new Request('https://market.example/recovery?kind=private&returnTo=%2F%09%2Fother.example'))
  expect(await response.text()).not.toMatch(/returnTo|private|other.example/)
})
