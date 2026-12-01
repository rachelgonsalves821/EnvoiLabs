# Proposed Gate 2 reviewed report authority

Status: proposed Platform contract for Gate 3 and Gate 5 review. No live
publisher or reviewer route is enabled by this document.

## Current gap

`publish_gate3_reviewed_report` accepts `supplied_reviews` from a service-role
caller. Its private quote decisions are written in the same transaction as
publication, so they do not prove that an authenticated researcher reviewed
the exact public claim, evidence set or hypothesis wording beforehand. The
separate public-text qualifier binds bytes and policy, but cannot prove human
semantic approval. A service caller must not mint either authority.

## Restricted decision receipt

Persist one immutable decision and authorization receipt for each reviewed
theme or frozen-brief hypothesis, plus a report-level executive-answer
decision. The writer uses the reviewer's own authenticated AAL2 request, not
the service key. Under the study/report lock it verifies current organization
membership, report version, frozen paid quote and scope, source-set version,
consent revision, active policy and exact proposal/decision identity. It
records `accept`, `edit` or `drop`, the reviewer auth user ID, causation ID and
server timestamp. The receipt binds the **exact reviewed UTF-8 text bytes**,
their SHA-256 digest, independently issued text-qualification receipt ID,
item position/brief hypothesis ID, count, approved denominator, confidence or
score meaning, complete supporting and contradicting source-version sets,
public quote spans and the precise proposal and decision bytes. A dropped
item has no public authorization.

The private review reader returns only persisted decisions and receipt IDs to
the restricted Gate 3 adapter. Each item receives its own authorization ID;
reusing one ID across two items fails. PostgreSQL JSONB serialization must not
be compared to a JavaScript `JSON.stringify` digest without a tested canonical
serializer. The suggested DB receipt stores exact text bytes/digests as
separate columns and compares structured JSON by value after strict parsing.

The authenticated writer has no direct table grant. Generic service role can
read the restricted receipt needed for publication, but cannot insert, update
or delete it or invoke the writer. The existing independent qualifier role
does not acquire human-decision authority. A current reviewer membership
loss, source rotation, consent withdrawal, policy change, quote/guide/brief
change, decision edit or byte change invalidates the receipt for publication
and the next report/export read. Deletion must use the restricted erasure path
and leave a content-free tombstone.

## Atomic publication

The service supplies IDs and the candidate public payload; the locked DB
publisher loads the persisted human receipts itself. It compares every
published claim, executive answer, hypothesis and quote to the authorized
item bytes and independently qualified text receipt. It maps the complete
source manifest to distinct currently approved respondent IDs under the same
source/consent/policy locks, requiring each finding count to equal distinct
supporters and total to equal the current approved population. It also
rechecks the frozen brief/guide/price and report version. It fails closed for
missing, extra, duplicate, stale, dropped or changed items. The current
qualified reader and CSV export require the same receipt currentness without
falling back to an older report. Public hypotheses stay `[]` until this path
and the separately reviewed hypothesis score contract pass.

## Disposable proof before integration

- AAL2 same-tenant researcher can attest an exact fictional item; AAL1,
  another tenant, service role and qualifier role cannot self-certify.
- A direct service-role publisher call with seven source rows owned by six
  approved people claiming seven of ten is denied with no publication, JSON
  or CSV. The separate `0c56efd` fixture covers this case pending pgTAP.
- Changed unsupported claim or hypothesis prose with an old review receipt,
  including a newly qualified text receipt, is denied at the direct RPC.
- A second source version, consent withdrawal, reviewer membership loss,
  policy rotation, guide/quote change and post-publication source invalidation
  withhold on a fresh signed-in read and CSV refresh.
- A two-connection test pauses publication while a source or consent write
  commits, then proves either serialization before publication or denial;
  the reader never serves a stale version.
- Exact replay is idempotent, while same causation with changed bytes fails.

This contract requires Gate 3's strict private decision/qualification fields
and Gate 5's mounted reviewer and current-report route to agree on exact item
IDs and bytes before a shared migration is allocated. The existing synthetic
report fixtures need their own authenticated AAL2 review step; no production
role grant or public publication flag follows from a fixture pass.
