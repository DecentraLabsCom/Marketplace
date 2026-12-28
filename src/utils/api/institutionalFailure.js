// Classify local service failures separately from HTTP responses received upstream.
export function institutionalFailure(error) {
  if (error?.code === 'INSTITUTIONAL_CIRCUIT_OPEN') {
    return { status: 503, code: error.code, headers: { 'Retry-After': String(error.retryAfter) } }
  }
  if (error?.code === 'INSTITUTION_REGISTRY_UNAVAILABLE') {
    return { status: 503, code: error.code }
  }
  return {}
}
