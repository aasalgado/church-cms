# Roadmap

## Phase 1

- [x] CMS Architecture
- [x] Admin Preview
- [x] Dance Studio Architecture Rename

---

## Phase 2

**Status: Completed**

### Sprint 2.1

- [x] Navbar
- [x] Footer
- [x] Metadata

### Sprint 2.2

- [x] Hero
- [x] Event Banner

### Sprint 2.3

- [x] Studio Introduction

### Sprint 2.4

- [x] Class Schedule
- [x] Dance Styles

### Sprint 2.5

- [x] Instructor
- [x] Contact

---

## Phase 3

**Status: Completed**

### Sprint 3.1

- [x] Brand Direction & Visual Audit

### Sprint 3.2

- [x] Brand Foundation & Brand Guide

### Sprint 3.3

- [x] Photography & Logo

### Sprint 3.4

- [x] Color System (3.4.1)
- [x] Typography (3.4.2)
- [x] Component Refinement (3.4.3)

### Sprint 3.5

- [x] Design System Implementation

### Sprint 3.6

- [x] Responsive QA & Final Visual Polish

---

## Future

- Visual Rebrand
- Backend
- Authentication
- Scheduling
- Payments
- Student Portal
- Multi-tenant SaaS
- Class Schedule dynamic management: add/remove/enable/disable classes, assign instructors, configure days, start dates, and times
- Event Banner enhancements: start date, end date, auto-publish, auto-expiration, optional CTA label and link

---

## Phase 4

**Status: Backend read-only milestone complete; frontend/admin work remains for later sprints**

### Sprint 4.1

- [x] Backend Architecture — Completed

### Sprint 4.2

- [x] Contracts & Runtime Schemas — Completed

### Sprint 4.3

- [x] ContentService Abstraction & API Adapter — Completed

### Sprint 4.4

- [x] Read-Only AWS Backend — Completed

### Sprint 4.5

- [x] Cognito Hosted Login & Admin Authentication — Completed
- [x] Browser Session Cookies & Protected `/admin` Routes — Completed
- [ ] Next.js frontend API integration for published CMS content
- [x] DynamoDB-Backed Admin Sessions & Least-Privilege Local IAM — Completed

### Sprint 4.6

- [ ] Draft Persistence & Validation

### Sprint 4.7

- [ ] S3 Media Uploads

### Sprint 4.8

- [ ] Publishing & Versioning

### Sprint 4.9

- [ ] Monitoring & IAM Hardening

---

## Production Hardening (Deferred)

The following items were identified during Milestone 3 and are deferred to a future sprint:

- Reassess 27 npm dependency vulnerabilities.
- Implement automated end-to-end authentication testing.
- Migrate local administrator credentials from permanent source-profile to IAM Identity Center or equivalent temporary credentials.
- Evaluate and implement protected API Gateway endpoint authorization strategy (Cognito JWT-based or IAM-based server-to-server).
- Implement token retention, refresh, and revocation if required by the protected API architecture.
- Implement server action and API mutation authentication and authorization enforcement.
- Implement session invalidation on group membership changes.
- Resolve Vite configuration-loader warning.
- Resolve pending npm install-script approvals (`fsevents`, `sharp`).
- Git commit and push Milestone 3 work.
