'use client'

import { useState } from 'react'
import Link from 'next/link'
import PropTypes from 'prop-types'
import { ErrorBoundary, ErrorCategory } from '@/utils/errorBoundaries'

export default function UserAreaBoundary({ area, children }) {
  const [attempt, setAttempt] = useState(0)

  function reportFailure(_error, info) {
    // Keep component names for diagnosis without logging props, paths or error text.
    const components = (info?.componentStack || '').split('\n')
      .map(line => line.match(/^\s*at ([a-zA-Z_$][\w$]{0,64})(?:\s|$)/)?.[1])
      .filter(Boolean).slice(0, 8)
    console.error('[Marketplace] Render failed', { area, components })
  }

  return (
    <ErrorBoundary key={attempt} name={area} category={ErrorCategory.UI} onError={reportFailure}
      fallback={() => (
        <section role="alert" className="mx-auto my-12 max-w-lg rounded-xl bg-white p-6 text-slate-900">
          <h2 className="text-xl font-semibold">We couldn’t display your {area}</h2>
          <p className="my-4">Please try again. If this continues, contact support with the time of the error.</p>
          <button type="button" className="rounded-lg bg-brand px-4 py-2 text-white" onClick={() => setAttempt(n => n + 1)}>
            Try again
          </button>
          <Link className="ml-4 underline" href="/">Browse labs</Link>
        </section>
      )}>
      {children}
    </ErrorBoundary>
  )
}

UserAreaBoundary.propTypes = {
  area: PropTypes.oneOf(['account', 'dashboard']).isRequired,
  children: PropTypes.node.isRequired,
}
