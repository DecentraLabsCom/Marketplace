import { ImageResponse } from 'next/og'

export const socialImageAlt = 'DecentraLabs Marketplace: remote STEM laboratories and engineering simulations for higher and vocational education.'
export const socialImageSize = { width: 1200, height: 630 }
export const socialImageContentType = 'image/png'

export function createSocialImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          padding: '72px 84px',
          background: 'linear-gradient(135deg, #202729 0%, #30383a 100%)',
          color: '#f7f8fa',
          position: 'relative',
        }}
      >
        <div
          style={{
            position: 'absolute',
            right: '-70px',
            top: '-160px',
            width: '590px',
            height: '590px',
            border: '2px solid rgba(174, 151, 212, 0.28)',
            borderRadius: '50%',
          }}
        />
        <div
          style={{
            position: 'absolute',
            right: '22px',
            top: '-70px',
            width: '410px',
            height: '410px',
            border: '2px solid rgba(142, 194, 198, 0.2)',
            borderRadius: '50%',
          }}
        />
        <div style={{ display: 'flex', color: '#b7a3d8', fontSize: 26, fontWeight: 700, letterSpacing: 4 }}>
          DECENTRALABS
        </div>
        <div style={{ display: 'flex', color: '#8ec2c6', fontSize: 22, fontWeight: 600, letterSpacing: 6, marginTop: 6 }}>
          MARKETPLACE
        </div>
        <div style={{ display: 'flex', fontSize: 58, fontWeight: 700, lineHeight: 1.15, marginTop: 46, maxWidth: 970 }}>
          Remote STEM laboratories
        </div>
        <div style={{ display: 'flex', color: '#d8dfe1', fontSize: 28, lineHeight: 1.35, marginTop: 18, maxWidth: 890 }}>
          Engineering experiments and FMU simulations for university and vocational education.
        </div>
        <div style={{ display: 'flex', color: '#b7a3d8', fontSize: 20, fontWeight: 600, marginTop: 42 }}>
          Discover labs · Explore simulations · Learn by doing
        </div>
      </div>
    ),
    socialImageSize,
  )
}
