describe('qFMU preview schedule', () => {
  it('prevents an off-grid change from being submitted for execution', () => {
    cy.intercept('POST', '/api/dev/fmu-connection', { statusCode: 503 }).as('connection')
    cy.intercept('POST', '/api/dev/fmu-access', {
      fmiVersion: '3.0',
      simulationType: 'CoSimulation',
      defaultStepSize: 0.1,
      variables: { u: { read: true, writeAt: ['runtime'] }, y1: { read: true } },
      modelVariables: [
        { name: 'u', type: 'Float64', causality: 'input', variability: 'continuous', start: 0 },
        { name: 'y1', type: 'Float64', causality: 'output', variability: 'continuous' },
      ],
    }).as('previewAccess')

    cy.visit('/dev/qfmu')
    cy.wait('@previewAccess').its('request.body').should('deep.equal', { demo: 'qfmu' })
    cy.contains('h1', 'Linear systems').should('be.visible')
    cy.get('button[aria-label="Schedule changes (0)"]').click()
    cy.contains('button', 'Add change').click()
    cy.get('input[aria-label="Time for u"]').clear().type('0.001').blur()
    cy.get('[role="alert"]').should('contain.text', 'must align with a simulation step')
    cy.get('button[aria-label="Close modal"]').click()
    cy.contains('button', 'Run model').click()
    cy.get('[role="dialog"]').should('contain.text', 'must align with a simulation step')
    cy.get('button[aria-label="Remove u change"]').click()
    cy.contains('No changes scheduled').should('be.visible')
    cy.get('[role="alert"]').should('not.exist')
    cy.get('@connection.all').should('have.length', 0)
  })
})
