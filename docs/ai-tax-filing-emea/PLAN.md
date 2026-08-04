# AI Tax Filing Assistant — EMEA (Bosnia, France, Belgium)

Planning document only. This app is a distinct product from the current
contents of this repository (ExamPrepAI) and is expected to be built out in
its own repository. This doc is the architecture + phased task breakdown to
bootstrap that build.

**Decisions locked in for the initial build:**
- UI language: **English only** at launch. i18n (FR / BS / NL) is designed
  for structurally (all user-facing strings routed through a translation
  layer) but not populated until a later phase.
- OCR: **Tesseract** (open source, self-hosted, no per-page cloud cost or
  API key). LLM vision (Claude) is used as a fallback/refinement pass over
  Tesseract's raw text for messy scans and structured-field extraction, not
  as the primary OCR engine.

---

## 1. Product summary

Freelancers, expats, and individuals in Bosnia, France, and Belgium upload
their tax documents (salary slips, invoices, bank statements, local tax
forms), get AI-identified deductions specific to their jurisdiction, chat
with an AI assistant about their situation, and walk through a wizard that
produces a filled, export-ready tax return packet plus SEPA/domestic
direct-debit instructions for any filing fee.

Out of scope for MVP: direct e-filing into government systems (Impôts,
Tax-on-web, Porezna uprava/UIO APIs vary too much in access model — see
§8). MVP output is a complete, correct, ready-to-submit packet.

---

## 2. Tech stack

| Layer | Choice | Notes |
|---|---|---|
| Frontend | React + TypeScript + Tailwind CSS | Wrapped with Capacitor for iOS/Android later; web-first |
| Backend | FastAPI (Python 3.12) | Async, OpenAPI docs for free, good OCR/ML ecosystem |
| DB | MongoDB (Atlas or self-hosted) | Document model fits variable per-country form shapes well |
| OCR | Tesseract (`pytesseract` + `pdf2image`) | Self-hosted; LLM refinement pass on top |
| AI | Claude (primary) via Anthropic API | Chat assistant, deduction reasoning, OCR refinement, form field mapping |
| Auth | JWT (access + refresh) | `python-jose` + `passlib[bcrypt]` |
| File storage | S3-compatible bucket (or GridFS for MVP) | Encrypted at rest |
| Task queue | (Phase 2+) Celery or arq + Redis | OCR/LLM extraction is slow — must not block request thread |

---

## 3. Architecture

```
┌─────────────────┐      HTTPS/JSON       ┌──────────────────────┐
│  React + TS SPA │ ───────────────────── │      FastAPI          │
│  (Capacitor wrap)│                        │  ┌─────────────────┐│
└─────────────────┘                        │  │ auth router      ││
        │                                   │  │ documents router ││
        │  WS/SSE (chat streaming)          │  │ tax-engine router││
        └──────────────────────────────────▶│  │ chat router      ││
                                             │  │ filing router    ││
                                             │  └─────────────────┘│
                                             └──────────┬───────────┘
                                                         │
                        ┌────────────────────────────────┼───────────────────────┐
                        ▼                                ▼                       ▼
                ┌───────────────┐              ┌──────────────────┐     ┌────────────────┐
                │   MongoDB      │              │  OCR worker       │     │  Claude API     │
                │ (encrypted     │              │  (Tesseract +     │     │  (chat, extract │
                │  fields)       │              │   LLM refine)     │     │  refine, rules) │
                └───────────────┘              └──────────────────┘     └────────────────┘
```

Country-specific logic (deduction rules, form templates, document type
recognizers) is isolated behind a **Tax Jurisdiction Plugin** interface so
Bosnia/France/Belgium each live in their own module and a 4th country is an
addition, not a rewrite.

```
backend/app/tax_engine/
  base.py                # JurisdictionPlugin protocol
  bosnia/
    rules.py             # deduction rule set
    forms.py             # official form field mapping
    documents.py         # doc-type classifier for BA formats
  france/
    rules.py
    forms.py
    documents.py
  belgium/
    rules.py
    forms.py
    documents.py
```

---

## 4. Data model (MongoDB collections)

**users**
```
_id, email, password_hash, created_at,
country: "BA" | "FR" | "BE",
locale: "en",              # fixed at "en" for MVP, field exists for later i18n
mfa_enabled: bool
```

**tax_profiles**
```
_id, user_id, tax_year,
personal: { full_name, dob, tax_id_masked, marital_status, dependents: [...] },
employment: { type: "salaried"|"freelance"|"mixed", employer_info: [...] },
country: "BA"|"FR"|"BE",
status: "draft"|"documents_pending"|"review"|"ready_to_file"|"filed"
```

**documents**
```
_id, tax_profile_id, uploaded_at,
storage_key,                 # S3/GridFS pointer, never raw file in Mongo
doc_type: "salary_slip"|"invoice"|"bank_statement"|"official_form"|"other",
ocr_status: "pending"|"processing"|"done"|"failed",
extracted_fields: { ... },   # normalized key/value from OCR+LLM pass
confidence: 0.0-1.0,
raw_text_ref: storage_key    # kept separately, not inline, for large docs
```

**deduction_findings**
```
_id, tax_profile_id, rule_id, country,
label, description, estimated_amount, currency,
supporting_document_ids: [...],
status: "suggested"|"accepted"|"rejected",
explanation                  # LLM-generated plain-language why
```

**chat_sessions / chat_messages**
```
chat_sessions: { _id, tax_profile_id, created_at }
chat_messages: { _id, session_id, role: "user"|"assistant", content, created_at,
                  context_snapshot: { profile_id, doc_ids_referenced } }
```

**filings**
```
_id, tax_profile_id, generated_at, packet_storage_key,
form_version, country,
payment: { method: "sepa"|"iban_transfer"|"bs_domestic", status: "pending"|"instructions_sent"|"confirmed" }
```

All PII-bearing fields (tax_id, dob, bank IBANs) are encrypted at the
application layer (Fernet/AES-GCM with a KMS-held key) before write, not
relied on Mongo-at-rest encryption alone — required given GDPR scope for
FR/BE and equivalent BA data-protection law.

---

## 5. Core feature breakdown

### 5.1 AI Document Parser
1. Upload → file stored → `documents` row created, `ocr_status=pending`.
2. Background worker: PDF/image → Tesseract → raw text.
3. LLM refinement call (Claude) with a country+doc-type-specific prompt
   that maps raw OCR text into the normalized `extracted_fields` schema
   (structured output / tool-call, not free text).
4. Confidence scoring: field-level, low-confidence fields flagged for user
   confirmation in the UI rather than silently trusted.

### 5.2 Multi-Country Tax Engine
- Each jurisdiction plugin exposes `evaluate(tax_profile, documents) -> list[DeductionFinding]`.
- Rule sets start as declarative YAML/JSON per country (income thresholds,
  deduction categories, required document types) interpreted by a shared
  rules evaluator — not hardcoded per-country if/else — so rule updates
  (which happen yearly per country) don't require redeploys of logic code.
- LLM is used for *explanation generation* and *ambiguous classification*
  (e.g., "is this invoice a deductible professional expense?"), the
  deterministic rule engine is the source of truth for what deductions
  are legally eligible.

### 5.3 Interactive AI Tax Assistant
- Chat endpoint streams via SSE.
- Each turn is grounded with: the user's `tax_profile`, current
  `deduction_findings`, and a per-country knowledge snippet (not the full
  tax code — curated summaries per jurisdiction to keep answers accurate
  and citable).
- Assistant can trigger actions (e.g., "mark this deduction accepted") via
  tool calls, not just answer questions.

### 5.4 Automated Filing Workflow
- Step wizard: personal details → document review → deduction
  confirmation → form preview → packet generation → payment instructions.
- Form auto-generation: fills the official form template (per country,
  per tax year) using `extracted_fields` + confirmed `deduction_findings`.
  Output as filled PDF (for FR/BE forms that have public PDF templates)
  and/or structured export matching Porezna uprava's accepted format for BA.
- Packet is versioned; regenerating after an edit creates a new
  `filings` entry rather than mutating in place, so there's an audit trail.

### 5.5 Direct Debit / Payment
- Not a payment processor integration for MVP — generates correct
  SEPA-format payment instructions (creditor IBAN/BIC, structured
  reference) for FR/BE and BA domestic bank transfer instructions,
  displayed + exportable, with a manual "mark as paid" confirmation step.
- A real SEPA Direct Debit mandate / PSP integration (e.g., GoCardless,
  Stripe) is a clearly separated future phase, not MVP scope, since it
  adds regulatory (PSD2) surface area.

---

## 6. Phased task breakdown

**Phase 1 — Project setup, schema, auth**
- Repo scaffold: `backend/` (FastAPI, Poetry/uv), `frontend/` (Vite + React + TS + Tailwind).
- MongoDB connection layer (Motor async driver), Pydantic models mirroring §4 collections.
- JWT auth: register/login/refresh, password hashing, route guards.
- CI: lint (ruff, eslint) + typecheck (mypy/tsc) + test (pytest, vitest) on PR.

**Phase 2 — Document upload & OCR**
- File upload endpoint → object storage, virus/type validation.
- Tesseract worker pipeline + task queue.
- LLM refinement pass + `extracted_fields` normalization per doc type.
- Document review UI (confirm/correct low-confidence fields).

**Phase 3 — Tax engine + AI assistant**
- Declarative rule format + evaluator engine.
- Bosnia, France, Belgium rule sets v1 (a defined, limited set of common
  deductions per country — not exhaustive tax-code coverage for MVP).
- Chat sidebar UI + SSE streaming + tool-calling for deduction actions.

**Phase 4 — Filing wizard**
- Wizard UI steps per §5.4.
- Form template fill engine (PDF field mapping per country/year).
- Payment instruction generation + manual confirmation tracking.

**Phase 5 — Mobile wrap, hardening, deployment**
- Capacitor wrap of the web app, mobile-specific QA.
- Security pass: encryption-at-rest for PII fields, rate limiting, audit
  logging, GDPR data-export/delete endpoints (required for FR/BE users).
- Deployment (containerized backend, static frontend hosting).

---

## 7. Security & compliance notes

- GDPR applies fully to France and Belgium users: need data export,
  right-to-erasure, and a documented lawful basis for processing tax data
  (consent, captured at signup).
- Bosnia has its own data protection law (Zakon o zaštiti ličnih podataka)
  with broadly similar principles — treat as GDPR-equivalent for MVP
  rather than building a separate compliance path.
- Tax documents are sensitive financial data: encrypt in transit (TLS) and
  at rest (application-layer field encryption for PII, encrypted bucket
  for raw files), least-privilege service credentials, no LLM provider
  data retention for prompts containing PII where the provider offers a
  zero-retention/enterprise option.

---

## 8. Open risk: direct government submission

Government e-filing access varies too much per country to commit to in
MVP:
- **France (impots.gouv.fr):** no public individual-taxpayer API; requires
  either FranceConnect-mediated flows or the user filing manually with our packet.
- **Belgium (Tax-on-web/MyMinfin):** similar — no straightforward
  programmatic submission path for a third-party app.
- **Bosnia (Porezna uprava FBiH / UIO):** entity-level (FBiH/RS/Brčko)
  fragmentation, no unified API.

MVP therefore produces a correct, complete, submission-ready packet and
leaves the actual submission click to the user (or their accountant),
revisiting direct integration per-country only if/when each government
exposes a viable path.

---

## 9. Next step

This plan is intended to seed a **new repository** for this product,
separate from the current `vanguard` (ExamPrepAI) codebase. Suggested
next action once the new repo exists: scaffold Phase 1 (backend + frontend
skeleton, Mongo schema, JWT auth) as the first PR.
