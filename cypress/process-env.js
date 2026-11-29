export function withCypressEnvironment(environment) {
  const childEnvironment = { ...environment };

  // On Windows Cypress' pre-launch verification can fail while updating the
  // binary state file in a user-scoped cache. The actual Cypress command still
  // launches the same pinned binary and reports launch failures directly.
  if (process.platform === 'win32') {
    childEnvironment.CYPRESS_SKIP_VERIFY ??= '1';
  }

  return childEnvironment;
}
