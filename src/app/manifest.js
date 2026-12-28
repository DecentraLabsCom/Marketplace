export default function manifest() {
  return {
    id: '/',
    name: 'DecentraLabs Marketplace',
    short_name: 'DecentraLabs',
    description: 'Discover remote laboratories and engineering simulations for university and vocational STEM education.',
    lang: 'en',
    dir: 'ltr',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#262B2D',
    theme_color: '#262B2D',
    icons: [
      {
        src: '/favicon.svg',
        sizes: 'any',
        type: 'image/svg+xml',
        purpose: 'any',
      },
      {
        src: '/favicon.ico',
        sizes: '48x48',
        type: 'image/x-icon',
        purpose: 'any',
      },
    ],
  }
}
