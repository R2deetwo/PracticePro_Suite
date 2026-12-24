# SENTRY — Product Strategy, Hardware Ecosystem, Action Centre Redesign & Security Intelligence

**Provenance:** owner-issued programme brief, pasted in session 2026-12-24 (SW-only start; hardware work explicitly deferred until HW access/testing is available). Stored verbatim below as the standing reference for all Sentry rounds — see also docs/audits/2026-12-20-sentry-* (standalone productisation, five phases shipped) and docs/SENTRY_ACCESS.md.

**Standing rules it fixes (already binding):** Sentry is an independent security product; its only PracticePro business integration is ATRIUM; **no Sentry↔VEGA integration ever** (no routes, APIs, workflows, data models, dependencies, or proposals). Hardware-agnostic, integration-led; no invented hardware compatibility; no fake integrations.

---

# PRACTICEPRO SENTRY — PRODUCT STRATEGY, HARDWARE ECOSYSTEM, ACTION CENTRE REDESIGN & SECURITY INTELLIGENCE

You are acting as the Principal Product Architect, Physical Security Systems Architect, Enterprise SaaS Architect and Lead Engineering Agent for PracticePro Systems Ltd.

Repository: `R2deetwo/PracticePro_Suite`

Your assignment is to advance **Sentry** into a credible, independently deployable Visitor Management and Physical Security Operations platform.

This is not simply a dashboard redesign or reporting exercise. We need to establish Sentry's long-term product direction, understand the physical-security industry, identify the hardware and software ecosystems it should support, and implement the appropriate architectural and product foundations.

There is one fundamental product boundary that must be respected throughout this assignment:

## NON-NEGOTIABLE PRODUCT BOUNDARY

**Sentry and VEGA have no business integration.**

Do not design, propose, implement or introduce integrations between Sentry and VEGA.

Do not connect Sentry visitor records, security events, credentials, access records, reports, incidents or operational workflows to VEGA.

Do not introduce shared business workflows, cross-product navigation, data exchange or feature dependencies between the two products.

Sentry is an independent security product.

Its only PracticePro product-level business integration is with **ATRIUM**.

Atrium is the estate and property-management platform. Sentry is the security and access-operations platform.

Their integration should allow relevant estate information to support security operations without making Sentry dependent on Atrium.

Sentry must be independently purchasable, deployable and operational without Atrium.

Third-party integrations with CCTV, access-control systems, RFID hardware, intercoms, vehicle recognition systems and other physical-security infrastructure are entirely separate from this product boundary and should be pursued according to the strategy below.

The four workstreams are:

1. Sentry product strategy and industry assessment.
2. Hardware and third-party software integration architecture.
3. Sentry Action Centre redesign.
4. Security reporting, footfall analytics and operational intelligence.

Execute the assessment and implementation in one coordinated delivery. Do not stop after producing recommendations.

---

# PART A — UNDERSTAND THE INDUSTRY AND DEFINE SENTRY'S PRODUCT DIRECTION

Before making architectural or UI changes, conduct a substantive industry and product assessment.

Do not assume that Sentry's current feature set defines its ultimate market opportunity.

Research established products and providers in the following categories.

### 1. Visitor management platforms

Investigate:

- Envoy.
- Sign In App / Proxyclick.
- Other established enterprise visitor-management providers.

Examine:

- Visitor invitations and pre-registration.
- Host notifications and approvals.
- Identity verification.
- QR credentials and visitor badges.
- Contractor and delivery management.
- Check-in/check-out.
- Emergency mustering.
- Visitor history and audit trails.
- Existing access-control integrations.
- Multi-site management.

### 2. Physical access-control platforms

Investigate:

- HID.
- Genetec.
- Brivo.
- Verkada.
- Other relevant access-control providers.

Examine:

- RFID cards and key fobs.
- Mobile credentials.
- PIN access.
- Readers and access-control panels.
- Door and gate controllers.
- Turnstiles and barriers.
- Access schedules.
- Restricted zones.
- Access-granted and access-denied events.
- Credential issuance and revocation.

### 3. CCTV and video-security platforms

Investigate:

- Genetec Security Center.
- Verkada.
- Milestone XProtect.
- ONVIF-compatible camera and VMS ecosystems.

Examine:

- IP cameras.
- NVRs and VMS platforms.
- Video-event integration.
- Video retrieval and playback.
- Camera health.
- Motion and intrusion events.
- People and vehicle counting.
- ANPR/LPR.
- Video analytics.
- Incident investigation and evidence preservation.

### 4. Other physical security systems

Investigate:

- Video intercoms.
- Gatehouse communication systems.
- Electronic locks.
- Biometric readers.
- ID/document scanners.
- Visitor kiosks.
- Badge printers.
- Vehicle access systems.
- Alarm and intrusion systems.
- Security patrol and incident-management systems.
- Relevant building-management systems.

### 5. Standards and protocols

Assess:

- ONVIF Profiles T, G and M.
- ONVIF access-control profiles.
- OSDP and Secure Channel.
- Legacy Wiegand compatibility.
- Manufacturer APIs and SDKs.
- Webhooks and event-driven integrations.
- Local network communication and secure gateway patterns.

Explain what each standard enables, its limitations and its practical relevance to Sentry.

### Required assessment

Produce an internal product and technical assessment establishing:

1. What Sentry should become.
2. Its immediate market category.
3. Its adjacent expansion opportunities.
4. Its core capabilities.
5. Its priority integrations.
6. Its deferred capabilities.
7. Its hardware and third-party dependencies.
8. Its commercial opportunities.
9. Its competitive differentiation.

Pay particular attention to Nigeria and the wider African market, where organisations may already own CCTV cameras, access readers, gate barriers and security equipment supplied by different vendors.

Our proposition should be that organisations can maximise the value of their existing security infrastructure through Sentry without having to replace everything.

---

# PART B — ESTABLISH SENTRY'S PRODUCT IDENTITY

Sentry is a **Security Operations and Access Management platform**.

It is not VEGA with different colours. It is not Atrium with a security module. It is not a generic business administration dashboard.

Sentry's central responsibility is to understand and coordinate:

- People.
- Places.
- Permissions.
- Credentials.
- Access points.
- Security personnel.
- Connected devices.
- Access events.
- Incidents.
- Evidence.
- Occupancy and movement records.

### 1. The operational model

Distinguish between:

1. Invitation.
2. Authorisation.
3. Credential issuance.
4. Credential presentation.
5. Access decision.
6. Confirmed physical entry, where supported.
7. Recorded presence.
8. Recorded exit.
9. Completed visit.

Do not treat these events as interchangeable.

A QR scan does not necessarily prove physical entry. An access-control system granting access does not necessarily prove that a person passed through a door.

Where the system cannot establish a fact, communicate the limitation.

### 2. Product layers

**Layer 1 — Visitor and access operations**

- Visitor management.
- Authorisations.
- Walk-ins.
- Host directory.
- Residents and occupants where applicable.
- Contractors and deliveries.
- Staff passes.
- QR credentials.
- Gatehouse operations.
- Check-in/check-out.
- On-site register.
- Security exceptions.
- Incident records.
- Audit history.

**Layer 2 — Existing hardware integration**

- RFID cards and readers.
- Access-control panels.
- Door and gate controllers.
- CCTV and VMS/NVR platforms.
- Intercoms.
- Turnstiles and barriers.
- Vehicle recognition.
- Badge printers and kiosks.

**Layer 3 — Security intelligence**

- Access-event correlation.
- Video-event correlation.
- Footfall analysis.
- Occupancy reporting.
- Unusual access patterns.
- Device health.
- Incident investigation.
- Emergency mustering.
- Security reporting.

**Layer 4 — Independent enterprise integrations**

- HR and workforce systems.
- Identity providers.
- Facilities management.
- Third-party property systems where commercially justified.
- Security platforms.
- External incident-management systems.

These layers form one product roadmap, not four separate applications.

---

# PART C — HARDWARE AND THIRD-PARTY SOFTWARE INTEGRATION ARCHITECTURE

Sentry must be hardware-agnostic and integration-led.

Customers should be able to use their existing compatible security equipment.

### 1. Device architecture

Establish an appropriate model for:

- Organisation.
- Site.
- Building.
- Zone.
- Entrance.
- Gate.
- Door.
- Access point.
- Device.
- Device type.
- Manufacturer.
- Model.
- External identifier.
- Connection status.
- Integration status.
- Last communication.
- Supported capabilities.
- Assigned location.

Do not create device records merely for display. Define their relationships with access events and operational workflows.

### 2. Supported device categories

**Access control**
- RFID readers.
- Card readers.
- PIN readers.
- QR readers.
- Access-control panels.
- Electronic door controllers.
- Turnstiles.
- Gate barriers.

**Video**
- IP cameras.
- NVRs.
- VMS platforms.
- Video analytics systems.

**Other equipment**
- Intercoms.
- Badge printers.
- Visitor kiosks.
- Vehicle recognition systems.
- Intrusion and alarm systems.

### 3. Credential architecture

Sentry must not be limited to QR passes.

Establish a credential abstraction capable of supporting:

- QR credentials.
- RFID cards.
- NFC credentials.
- PIN credentials.
- Mobile credentials.
- Printed badges.
- External access-control credentials.

Associate credentials with the relevant person or visit, issuing organisation, authorisation, applicable access point, validity period, status, revocation information and external identifier where applicable.

Do not invent proprietary hardware protocols where a supported third-party integration is more practical.

### 4. Access-event architecture

Create a consistent event model capable of receiving information from:

- Sentry QR workflows.
- Manual gatehouse operations.
- External access-control systems.
- Connected readers.
- Connected gate controllers.
- Video analytics systems.
- Other supported security integrations.

Preserve:

- Source system.
- Source device.
- Organisation and site.
- Access point.
- Person or credential reference where known.
- Event type.
- Event timestamp.
- Ingestion timestamp.
- Result.
- Correlation identifier.
- Relevant metadata.
- Evidence reference.

Handle duplicate events, late-arriving events, offline devices and timestamp discrepancies.

All event ingestion must enforce tenant isolation and authentication.

### 5. Local site connector

Investigate and design a secure local connector for customer premises.

It should eventually support:

- Secure outbound communication with Sentry.
- Authenticated device registration.
- Approved event collection.
- Secure command handling where supported.
- Offline buffering.
- Retry and reconciliation.
- Device health reporting.
- Version management.
- Monitoring and audit logging.

Do not expose customer hardware directly to the public internet.

Existing local access controllers should continue to make physical access decisions when internet connectivity is unavailable, wherever their architecture supports that.

For this delivery, design and document the connector architecture and implement only foundations that can be safely tested with the existing repository.

Do not invent hardware-control mechanisms.

### 6. CCTV and video integration

Sentry should initially integrate with existing video systems rather than replace them.

Progression:

**Stage A — Video association**

Associate access events with relevant cameras, locations, timestamps and authorised playback references.

**Stage B — Video-event correlation**

Receive supported motion, line-crossing, camera-tampering, people-counting and vehicle-detection events.

**Stage C — Security intelligence**

Correlate access records and video events for authorised investigations.

**Stage D — Advanced analytics**

Consider advanced tracking and AI-assisted investigation only after establishing technical feasibility, customer demand, legal justification and appropriate safeguards.

Do not claim universal camera compatibility.

Distinguish camera connectivity, video retrieval, event ingestion and analytics.

### 7. Integration management

Provide a coherent model for:

- Connected systems.
- Device inventory.
- Connection status.
- Last successful communication.
- Failed synchronisations.
- Pending events.
- Integration errors.
- Configuration.
- Supported capabilities.
- Diagnostics.

Do not advertise an integration as available until it has been implemented and verified.

### 8. Priority

| Integration | Priority |
|---|---|
| Existing QR workflow | Immediate |
| RFID/card credential association | Immediate architectural support |
| External access-event ingestion | High |
| Access-control APIs/webhooks | High |
| CCTV/VMS association | High |
| Secure local connector | High architectural priority |
| Intercom and host confirmation | High |
| Vehicle access and ANPR | Medium |
| Turnstile/barrier control | Medium |
| Advanced video analytics | Later |
| Cross-camera identity tracking | Deferred |
| Proprietary hardware manufacturing | Out of scope |

Validate these priorities against the repository and research.

---

# PART D — REDESIGN SENTRY AS A SECURITY ACTION CENTRE

The existing Sentry experience still feels too much like VEGA or Atrium in its presentation of administrative pages and dashboards.

That is not the intended direction.

Sentry must feel like a dedicated security operations console.

The primary user is trying to understand what is happening at a property, who is entering or leaving, what requires attention and whether there is a security issue.

### 1. Inspect the implementation

At minimum inspect:

- `SentryAdminSurface.tsx`
- `SentryPortal.tsx`
- `SentryVerifier.tsx`
- `SentryGateLog.tsx`
- `SentryCsoConsole.tsx`
- `SentryHostDirectoryPanel.tsx`
- `SentryVisitorAuthorisationPanel.tsx`
- `SentryReportsPanel.tsx`
- `GatekeeperInterface.tsx`
- `convex/visitorManagement.ts`
- `convex/schema.ts`
- `convex/crons.ts`

Also inspect routing, navigation, permissions, onboarding and billing.

Preserve existing working gatehouse and operator workflows.

### 2. Navigation

Use this proposed structure, adapting it to actual implemented functionality.

**OPERATIONS**
- Live Operations.
- Visitor Activity.
- Access Queue.
- On-Site Register.
- Gatehouse Stations.

**PEOPLE**
- Residents and Hosts.
- Visitor Directory.
- Staff and Contractors.
- Staff Passes.

**SECURITY**
- Exceptions and Alerts.
- Incidents.
- Access History.
- Security Events.

**INTELLIGENCE**
- Reports.
- Footfall Analytics.
- Staff Attendance.
- Audit History.

**INFRASTRUCTURE**
- Devices and Access Points.
- Cameras and Video Systems.
- Integrations.
- Integration Health.

**ADMINISTRATION**
- Facilities and Gates.
- Authorisations and Policies.
- Organisation Settings.
- Subscription and Usage.

Do not create empty pages to populate navigation.

### 3. Live Operations

Make Live Operations the primary landing page.

It must answer:

- What is happening now?
- Who is on site?
- Who is expected?
- Who requires approval?
- Which visitors are waiting?
- Which access attempts failed?
- Which incidents need attention?
- Which gates or devices are offline?
- What happened recently?

Include:

**Operational status**
- Site status.
- Active gates.
- Devices online/offline.
- People recorded on site.
- Pending approvals.
- Outstanding security exceptions.

**Active operations**
- Current arrivals.
- Pending authorisations.
- Waiting visitors.
- Recent access decisions.
- Active incidents.

**Action queue**
- Items requiring intervention.
- Failed access attempts.
- Expired credentials.
- Unmatched or unconfirmed entries.
- Device connectivity issues.
- Unresolved exceptions.

**On-site register**
- Person.
- Visitor or staff category.
- Host.
- Entry time.
- Entry point.
- Credential/access method.
- Current status.

**Recent activity**
- Chronological security events.
- Gate activity.
- Approvals.
- Access decisions.
- Check-ins and check-outs.
- Incident updates.

Keep the layout compact and operational.

### 4. Gatehouse experience

Optimise for speed and accuracy.

An operator should be able to:

1. Identify an arriving visitor.
2. Locate an invitation.
3. Verify the host.
4. Confirm authorisation.
5. Register a walk-in where permitted.
6. Issue or associate a credential.
7. Record arrival.
8. Handle access denial or an exception.
9. Record departure.
10. Review recent gate activity.

Do not require unnecessary navigation between administrative pages.

### 5. Separate operational and administrative roles

Distinguish:

- Security operations.
- Supervisor and management.
- System administration.

A gate operator should not automatically access billing, organisation-wide reports or integration secrets.

### 6. Visual direction

Use:

- Clear operational hierarchy.
- Compact information density.
- Persistent navigation.
- Strong status visibility.
- Chronological event streams.
- Action queues.
- Registers and tables where appropriate.
- Useful filters.
- Responsive desktop and tablet layouts.
- Proper light and dark themes.

Avoid:

- Generic SaaS dashboards.
- Oversized KPI cards.
- Excessive gradients.
- Decorative charts.
- Large empty hero sections.
- Long vertically stacked administration pages.
- Excessive nested containers.
- Reusing VEGA/Atrium page structures.

Retain Sentry's existing brand identity. Improve the information architecture and operational experience, not the brand for the sake of change.

---

# PART E — SECURITY REPORTING AND FOOTFALL ANALYTICS

This is an immediate implementation requirement.

Inspect existing reporting functionality before creating new systems.

Investigate:

- `getSentryDailyReport`
- `getSentrySecurityReport`
- `getStaffAttendance`
- Visitor-management queries.
- Check-in/check-out fields.
- Relevant indexes.
- Existing aggregation and cron infrastructure.

Reuse existing functions where appropriate.

### 1. Metrics

**Visitor activity**
- Total visits.
- Approved visits.
- Walk-ins.
- Rejected or denied visits.
- Cancelled visits.
- Completed visits.
- Outstanding visits.
- Average visit duration where reliable timestamps exist.

**Footfall**
- Daily entries.
- Daily exits.
- Hourly arrivals.
- Hourly departures.
- Peak activity periods.
- Activity by gate.
- Activity by category.
- Activity by date range.

**Occupancy**
- Current recorded occupancy.
- Entry/exit movement.
- Unmatched entry or exit records.
- Visits without recorded departure.
- Occupancy trends.

**Access control**
- Access granted.
- Access denied.
- Failed credential attempts.
- Expired credentials.
- Revoked credentials.
- Activity by location and device where supported.

**Staff and contractors**
- Attendance events.
- Contractor visits.
- Repeat visits.
- Staff pass usage.
- Attendance exceptions.

**Security operations**
- Incidents.
- Exceptions.
- Unresolved events.
- Response and resolution times where reliable timestamps exist.
- Gatehouse activity.
- Device availability and integration failures.

### 2. Data integrity

Do not calculate footfall by simply counting visitor records.

Distinguish invitations, visitor records, credential issuance, access attempts, successful access decisions, confirmed entries, confirmed exits and completed visits.

Do not count an invitation as an arrival.

Do not count access granted as confirmed physical entry unless the source system provides that evidence.

Do not silently assume missing check-out records mean someone remains on site indefinitely.

### 3. Date and timezone

Support:

- Today.
- Yesterday.
- This week.
- This month.
- Custom ranges.

Use the organisation/site timezone.

Ensure consistent date boundaries and UTC conversion.

### 4. Reporting interface

Implement an actual reporting experience with:

- Date filters.
- Site and gate filters.
- Visitor category filters.
- Activity summaries.
- Trend visualisations.
- Hourly distribution.
- Gate comparison.
- Access outcome breakdown.
- Detailed event tables.
- Secure export where supported.

Reports must answer practical questions for security supervisors and estate managers.

### 5. Aggregation and performance

Use indexed reads and existing Convex conventions.

Requirements:

- Avoid unbounded `.collect()` operations.
- Avoid retrieving large datasets and filtering them in JavaScript.
- Use bounded queries and pagination.
- Make rollups idempotent.
- Support safe backfills.
- Prevent duplicate aggregation.
- Handle late-arriving events.
- Provide reconciliation and drift detection.
- Preserve source records as authoritative.
- Maintain tenant and site isolation.

Investigate the `visitor_tokens` firm/date index opportunity. Confirm actual schema and timestamps before creating indexes.

Do not assume creation date is entry date.

Historical analytics must not slow down live gatehouse operations.

---

# PART F — EMERGENCY MANAGEMENT AND OCCUPANCY COMPLETENESS

Investigate an emergency mustering workflow.

Potential capabilities:

- Activate an emergency roll-call.
- Show the last recorded entry point.
- Identify people with outstanding visits.
- Identify staff and contractors recorded on site.
- Record confirmed safe status.
- Identify unconfirmed persons.
- Record the responsible operator.
- Preserve timestamped audit trails.
- Export emergency attendance registers.

Distinguish:

- Confirmed present.
- Last recorded as entered.
- Confirmed safe.
- Exit recorded.
- Status unconfirmed.

Do not claim to know someone's physical location merely because an access record exists.

Design the architecture, then determine implementation priority based on existing workflows.

---

# PART G — SECURITY, PRIVACY AND DATA GOVERNANCE

Sentry may process identity documents, visitor histories, access records, CCTV references and, in some deployments, biometric information.

Consider the Nigeria Data Protection Act 2023 and applicable requirements.

Requirements:

1. Enforce tenant and site isolation.
2. Apply least-privilege permissions.
3. Protect integration credentials and device secrets.
4. Maintain audit records for sensitive actions.
5. Define appropriate retention policies.
6. Separate video references from video storage where appropriate.
7. Avoid unnecessary identity or biometric collection.
8. Provide appropriate data access and deletion workflows.
9. Protect exported reports.
10. Ensure integration events cannot bypass authorisation.

Assess whether CCTV and advanced analytics require a data protection impact assessment or additional safeguards.

Do not introduce facial recognition, cross-camera identity tracking or biometric identification as ordinary default features.

Do not silently expand the purposes for which customer CCTV or visitor data is processed.

---

# PART H — ATRIUM INTEGRATION ONLY

This section defines the sole PracticePro product-level business integration for Sentry.

**Do not introduce VEGA integration anywhere in this implementation.**

### 1. Standalone Sentry

Sentry must work independently.

A customer must be able to:

- Subscribe to Sentry.
- Create and manage an organisation.
- Configure sites and gates.
- Invite operators and supervisors.
- Manage visitor workflows.
- Manage devices and integrations.
- Access reporting.
- Manage Sentry permissions and settings.

Atrium must not be required.

### 2. Atrium integration

Atrium may provide relevant estate and property context:

- Estates and properties.
- Residents.
- Hosts.
- Tenancies where relevant.
- Facilities.
- Contractor information.

Sentry remains the authoritative system for its own security operations, credentials, visitor events, access records and security incidents.

Atrium may consume appropriate Sentry information through controlled integration interfaces.

Examples:

- Atrium residents can be recognised as hosts or authorised occupants.
- Estate/property information can provide context for Sentry sites and access points.
- Relevant contractor information can support security authorisations.
- Sentry access activity can provide appropriate security context to authorised Atrium users.
- Estate operators can access Sentry through an authorised integration entry point.

Avoid unnecessary duplication of operational records.

### 3. Independence and isolation

- Sentry standalone must not depend on Atrium.
- Atrium integration must not create a second Sentry implementation.
- The same Sentry product and operational workflows should serve both contexts.
- Permissions and organisation boundaries must be respected.
- Atrium should not gain unrestricted access to Sentry security records.
- Sentry must preserve its own operational data ownership.

Use controlled interfaces and appropriate integration boundaries.

**No VEGA routes, APIs, shared business workflows, data models, dependencies or integration proposals should be introduced.**

---

# PART I — COMMERCIAL AND HARDWARE PARTNER STRATEGY

Assess a practical commercial model.

Potential core subscription:

- Visitor management.
- Gatehouse operations.
- Authorisations.
- Basic access records.
- Core reporting.

Potential add-ons:

- Advanced analytics.
- Hardware integration.
- Multi-site management.
- Video integration.
- Advanced incident management.
- Vehicle access.
- Emergency mustering.
- Enterprise integrations.

Do not invent approved prices or change existing commercial terms without approval.

Identify which integrations should be:

- Included in the core subscription.
- Offered as paid add-ons.
- Subject to third-party licence fees.
- Delivered through installation partners.
- Reserved for enterprise plans.

Investigate partnerships with local security installers and systems integrators already supplying CCTV, RFID readers, access controllers, barriers, turnstiles and related equipment.

Sentry should become a software platform that can be deployed alongside existing installations.

PracticePro does not need to manufacture every physical component.

---

# PART J — IMPLEMENTATION AND DELIVERY RULES

This is an implementation assignment, not a strategy-only exercise.

### 1. Inspect before changing

Establish:

- Current branch and commit.
- Working-tree status.
- Existing Sentry implementation.
- Routes and navigation.
- Schemas and indexes.
- Reporting functions.
- Permissions.
- Standalone and Atrium entry contexts.
- Tests.
- Deployment requirements.

Read relevant existing documentation and Sentry delivery records.

Do not rebuild completed functionality.

### 2. Engineering principles

- Preserve working functionality.
- Prefer the smallest safe implementation.
- Follow existing architecture.
- Reuse existing infrastructure.
- Avoid unnecessary dependencies.
- Do not change unrelated VEGA functionality.
- Do not change existing commercial terms without approval.
- Do not invent hardware compatibility.
- Do not introduce insecure hardware-control shortcuts.
- Do not create fake integrations or placeholder capabilities presented as working features.

Do not repeatedly stop for approval on ordinary engineering decisions.

Where a decision genuinely requires owner approval, isolate it and continue independent work.

### 3. Delivery phases

**Phase 1 — Product and architecture assessment**
- Industry research.
- Repository inspection.
- Product boundaries.
- Hardware/software integration matrix.
- Device, credential and event architecture.
- Immediate implementation opportunities.

**Phase 2 — Action Centre**
- Sentry navigation.
- Live Operations.
- Operational queues.
- On-site register.
- Gatehouse workflows.
- Administration separation.
- Standalone and Atrium contexts.

**Phase 3 — Reporting and footfall**
- Source-data audit.
- Accurate metrics.
- Indexed query optimisation.
- Rollups.
- Reporting interface.
- Reconciliation against source records.

**Phase 4 — Integration foundations**
- Device and integration models.
- Credential abstraction where justified.
- External access-event ingestion foundations.
- Integration health and diagnostics.
- Local connector design and safe implementation foundations.

**Phase 5 — Verification and production readiness**
- Tests.
- Standalone and Atrium verification.
- Tenant isolation.
- Permissions.
- Reporting accuracy.
- Performance.
- Production deployment where all gates pass.

Coordinate phases where safe. One lead agent must own overall Sentry product architecture and UI coherence. Do not allow multiple agents to independently redesign the same shell.

---

# PART K — TESTING AND ACCEPTANCE

### Product and UX
- Sentry opens into Live Operations.
- Navigation reflects security operations.
- Gatehouse workflows remain usable.
- Administration is separate from operator workflows.
- Standalone Sentry works independently.
- Atrium integration uses the same Sentry experience.
- Desktop and tablet layouts work.
- Light and dark modes work.
- No fake integration screens are presented as operational.

### Security and data
- Cross-tenant access is rejected.
- Permissions are enforced.
- Credential expiry and revocation work.
- Duplicate events do not inflate reports.
- Late-arriving events are handled.
- Unconfirmed entries and exits are represented accurately.
- Device events preserve source identity.
- Integration secrets are protected.

### Analytics
- Reports reconcile with source records.
- Invitations are not counted as physical entries.
- Entry and exit figures are distinct.
- Occupancy accounts for incomplete records.
- Timezone boundaries are correct.
- Rollups are idempotent.
- Backfills do not duplicate data.
- Historical reporting remains accurate.

### Integration
- Unsupported devices are not shown as connected.
- Integration health is distinguishable from device health.
- Failed integrations are visible.
- Event ingestion is authenticated.
- Duplicate external events are handled.
- Local connector architecture does not expose private networks.

Run relevant type checks, lint, unit tests, integration tests and production builds.

Do not weaken tests or remove assertions to obtain a green build.

---

# PART L — FINAL DELIVERY REPORT

Provide:

1. Product direction and differentiation.
2. Industry findings.
3. Hardware and software integration matrix.
4. Actual architecture changes.
5. Action Centre changes.
6. Reporting and analytics delivered.
7. Performance improvements.
8. Security and privacy changes.
9. Test results.
10. Commit and deployment evidence.
11. Remaining work, categorised as:
   - Ready for implementation.
   - Requires hardware/vendor access.
   - Requires commercial approval.
   - Requires legal/privacy review.
   - Deferred strategic capability.

Distinguish clearly between:

- Implemented and verified.
- Implemented but not tested against real hardware.
- Designed but not implemented.
- Dependent on third-party equipment or services.
- Deferred.

Do not report successful deployment without evidence.

Do not claim hardware compatibility without testing.

---

# FINAL PRODUCT PRINCIPLE

**Sentry is an independent security operations and access-management platform that connects people, premises, access-control infrastructure and security operations.**

It should allow customers to manage visitors and access today, connect equipment they already own, and progressively gain a unified understanding of security activity across their premises.

It should work as a standalone product.

Its only PracticePro product-level business integration is with Atrium.

It must have no business integration with VEGA.

It should not require customers to replace all their existing hardware.

It should not become a generic dashboard.

It should not attempt to manufacture every component of a physical-security ecosystem.

It should own the security workflows, permissions, operational records, event correlation, reporting and third-party integrations that make existing systems more useful.

**Proceed with repository assessment and implementation. Deliver working changes, not merely recommendations.**