---
description: >-
  Learn how institutional users reserve and access laboratories in the
  DecentraLabs marketplace.
---

# Access Laboratories

DecentraLabs provides an institutional marketplace where students, researchers, and staff can reserve and access remote laboratories operated by integrated providers.

Customer access in the marketplace now follows a managed institutional model:

* users authenticate with their institution;
* reservations are handled through the marketplace and institutional backend;
* laboratory access is granted through short-lived gateway tokens issued after reservation checks.

Personal wallet login is not part of the customer access flow described in this guide.

---

## Prerequisites

Before you can reserve and access a laboratory, you need:

1. **Institutional access**\
   Your institution must be integrated with DecentraLabs and you must be able to sign in through the institutional login flow.

2. **Available service-credit entitlement**\
   Your institution or provider configuration must allow the reservation you want to make.

3. **Browser requirements**\
   A modern browser with JavaScript enabled. If a new window is used for
   institutional authorization, allow pop-ups for the Marketplace origin.

---

## Step-by-Step Guide

### 1. Sign in with Your Institution

Navigate to the [DecentraLabs Marketplace](https://www.decentralabs-marketplace.app) and use **Institutional Login**.

After a successful sign-in, the marketplace creates an institutional session for your user and loads the reservations and credits available to your organization. Credits are internal units and cannot be exchanged for cash.

![Institutional Login dialog](../.gitbook/assets/marketplace-institutional-login.png)

The dialog shows the current entry point: **Institutional Login** redirects to
the institution's SSO provider. A personal wallet is not part of this access
step.

The session may expire after a period of inactivity or when the institution's
SSO session ends. If Marketplace asks you to sign in again, complete
Institutional Login before retrying the reservation or access request.

For WebAuthn authorization, hover over your account details in the top
navigation and choose **Add passkey**. Keyboard users can focus the account
details; on touch devices, tap them. On Windows, Windows Hello can use
your Windows Hello PIN or biometrics to unlock the passkey. The PIN remains on
your device and is never sent to Marketplace. Adding a passkey keeps your
existing passkey available. If Windows Hello is not configured on your PC,
set it up first in **Windows Settings → Accounts → Sign-in options**.

If SSO succeeds but your institution has not registered an institutional
wallet with DecentraLabs as a consumer or provider, you can still browse the
Marketplace catalogue. The User Dashboard explains the registration status each
time you open it. Reservations and provider management become available after
your institution completes registration; contact an authorized representative
at your university about this process, or email contact@nebsyst.com for help.

---

### 2. Browse and Select a Laboratory

Explore the laboratories listed on the marketplace homepage. Each lab card shows:

* lab name and provider;
* price or credit consumption model;
* category and keywords;
* availability status.

Open the laboratory details page to review:

* description and documentation;
* supported equipment or software;
* provider information;
* booking and access requirements.

The normal catalogue contains listed laboratories. An unlisted lab may appear only when the explicit discovery filter is enabled; it is not eligible for public booking.

The catalogue refreshes periodically in the background. A brief refresh delay
does not prevent browsing or booking. Marketplace only shows a warning when the
last valid catalogue snapshot is significantly old; repeated warnings for the
same snapshot are suppressed during the browser session.

If a provider's metadata is temporarily unreachable during a refresh, the
catalogue retries the read and keeps the last complete snapshot instead of
replacing a lab's name or image with a generated fallback.

---

### 3. Reserve a Time Slot

From the reservation page, choose:

1. a date;
2. a start time;
3. a duration.

The marketplace shows:

* available slots;
* estimated credit usage;
* reservation constraints or conflicts.

Submit the reservation request to continue. The marketplace requests institutional authorization and records the reservation only after the backend and contract checks succeed.

Important booking rules:

- an external-provider reservation must start at least **10 minutes from now**;
- the laboratory's time zone is shown alongside your local time;
- available durations and booking periods are laboratory-specific; and
- concurrent FMU laboratories may show their current occupancy and maximum
  concurrent users.

See [Reservations and cancellations](reservations-and-cancellations.md) for
the complete lifecycle and cancellation rules.

---

### 4. Wait for Reservation Confirmation

Once the reservation request is submitted:

1. the marketplace records and validates the request against the configured backend and reservation model;
2. the institutional backend completes the authorization and on-chain execution;
3. the booking appears in your **User Dashboard** with its current status.

When confirmation succeeds, the reservation status changes to **Confirmed**.
Pending means that provider confirmation is still outstanding. If an external
provider does not confirm within the decision window, the request can expire
without capturing credits.

---

### 5. Cancel a Pending or Confirmed Reservation

Open the reservation from your **User Dashboard** and choose **Cancel** when it is available.

* a pending request and a confirmed reservation follow different cancellation paths;
* the marketplace checks that the reservation belongs to your institution and that its on-chain state can be cancelled;
* the confirmation screen shows the current credit-return and fee preview when the contract provides one;
* an expired source-credit date is shown as an advisory because it may affect part or all of the returned credits, but it does not disable cancellation when the on-chain preview says `cancellable=true`;
* the institutional backend and smart contract verify the final cancellation and amount again.

Cancellation is not a cash refund. A completed, expired, already cancelled or otherwise ineligible reservation cannot be cancelled from Marketplace.
An `ACCESS_AUTHORIZED` reservation is also not a consumer-cancellable state: the
Diamond reserves that state for provider-side `PROVIDER_SERVICE_FAILURE`
cancellation while the attestation grace period is open. Providers must use the
Lab Gateway's **Actionable Reservations** view for that path.

---

### 6. Access the Laboratory

At the scheduled time:

1. go to your **User Dashboard** or the lab page;
2. locate the active reservation;
3. click **Access** when the reservation window is open.

The marketplace then:

* validates the active reservation;
* performs institutional check-in when required;
* requests a short-lived access credential from the configured lab gateway;
* redirects you to the remote lab interface.

---

### 7. During the Session

During the reserved window:

* you can use the remote interface exposed by the provider;
* you may reconnect while the reservation remains active, depending on provider policy;
* you should save any work before the reservation end time.

For an FMU without a linked GLB scene or custom Three.js app, Marketplace shows
a download guide and automatically starts downloading the reservation's proxy
FMU (`proxy.fmu`; the filename may include the laboratory ID). Import the
downloaded `.fmu` into an FMI-compatible tool of your choice, configure your
experiment and run it there. Keep an internet connection: the model runs
remotely and access is limited to your reservation window. Use **Download
again** if your browser did not save the file. If access has expired, re-enter
the reserved laboratory to request a fresh file.

For a simulation with a linked GLB scene, the generated viewer offers three
execution modes when the FMU supports interactive sessions:

* **Batch** runs the full simulation. Set any input changes on the simulation
  timeline before starting.
* **Step by step** waits after each communication step. You can change
  runtime-writable inputs before advancing again.
* **Continuous (live)** advances in bounded batches of FMU output samples. The
  viewer adjusts the batch size from measured Executor compute cost, request
  cycle time and confirmed display delay. It does not change the FMU step size,
  and its cap depends on runtime and frame limits rather than the configured
  run length. It follows the latest sample while interactive and keeps the full
  timeline for replay afterward. You can change
  runtime-writable inputs while it runs; pending values are applied before the
  next batch, after the current batch completes. **Real time (1x)** is the
  default pace and targets one simulation second per real second. **Fastest**
  runs at the provider's maximum speed. If the model or connection cannot keep
  up, the scene falls behind the real-time clock without skipping simulation
  steps.

All three modes use the same starting inputs and simulation-time settings. The
Gateway enforces the provider's variable-write permissions. Interactive modes
are available for FMI 2/3 Co-Simulation models; other simulation types keep the
batch controls. Interactive modes connect from the browser to the provider
Gateway. On each full navigation to `/simulation/{labId}`, Marketplace reads
that lab's registered on-chain `accessURI` and adds only its HTTPS and WSS
origins to the page CSP. No per-Gateway CSP environment entry is needed. The
provider must still allow the Marketplace page origin in its Gateway CORS
configuration.

#### FMI defaults, units and tolerance

The generated controls use valid FMI `DefaultExperiment` start time, stop time
and step size as their initial values where those controls apply. If a field is
absent or invalid, Marketplace fills it with a simulation-tool default.
Scheduled Execution is clock-driven and has no generic step-size control. In
the GLB viewer, stop time can be left blank for open-ended Continuous
execution; Batch requires a finite stop time. The FMU's declared time unit
labels the controls, timeline and simulation-time graph axis; when it is
absent, the UI uses `s`. The labels do not rescale the FMU's time values.

When declared, `DefaultExperiment.tolerance` appears as read-only FMI metadata.
If the selected FMI-LS experiment declares its own tolerance, that value takes
precedence for the run. The Gateway Executor passes the effective value to FMI
initialization and uses it in its internal Model Exchange and FMI-LS-DAE
integration. Marketplace does not add a separate editable tolerance control.

#### FMI structure and capabilities

Open **FMI relationships and events** to inspect declared output dependencies,
state derivatives, clocked states, initial unknowns, event indicators, and FMI
Co-Simulation/Model Exchange interfaces and capabilities. The panel filters
variables and dependency links using the reservation's read or write
permissions. These declarations describe the FMU; Gateway runtime support and
reservation policy determine which features are available in the session.
In the GLB graph selector, choosing an input highlights outputs whose FMI
ModelStructure declaration lists that input as a dependency. The binding
assistant shows the related inputs for a chosen output. These are suggestions;
they do not remove other choices or assign GLB nodes and axes.

#### Graphs and event markers

The GLB viewer can plot selected scalar FMI inputs and outputs against
simulation time or another scalar model variable. Axis labels and variable
values use FMI display units when available, and simulation time uses the
declared FMI time unit without rescaling the samples.
After a run, event, early-return, discontinuity and termination samples can be
marked on the timeline. Select a marker to seek the viewer to that sample.

At the end of the reservation window, access is closed automatically by the provider-side access controls.

---

## Frequently Asked Questions

### What if my institution is not integrated?

You will not be able to use the institutional customer flow until your institution is configured in the platform.

### What if the reservation is not confirmed?

Check your **User Dashboard** for the current status. If the reservation remains pending or fails, contact the provider or platform support according to your institution's support path.

### Can I access the lab before the start time?

No. Access is granted only during the valid reservation window.

### What if I lose connection during the session?

If the reservation is still active, you can return to the marketplace and use **Access** again. Reconnection behavior depends on the provider configuration.

---

For common login, credit, metadata and Gateway failures, see
[Troubleshooting](troubleshooting.md).

Last reviewed: 2026-10-06
