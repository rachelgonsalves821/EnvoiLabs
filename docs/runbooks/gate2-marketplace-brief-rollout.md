# Marketplace brief approval rollout preflight

Migration `20261124022500_gate2_reviewable_marketplace_brief.sql` requires a
stored decision and one to five nonblank hypotheses before AAL2 scope approval,
new quote creation, Checkout, or paid launch. It deliberately rejects an older
version-101-or-later quote whose frozen brief lacks those fields.

Before any hosted staging apply, run the count-only
`packages/db/scripts/gate2-marketplace-brief-preflight.sql` against the
dedicated protected preview using a read-only database session. Record the
project identity, migration head, timestamp, and every returned count. A
database with no matching quotes returns no rows.

If any `incomplete_count` is nonzero, hold migration 225 on that project.
Handle already paid or fielding studies through the existing approved release
and its established completion/refund process before the cutover. Review each
remaining incomplete draft through the signed-in form and create a new brief
and approval before any new quote. Never edit a frozen quoted brief, invent an
AAL2 approval, or treat prior payment as evidence of reviewed hypotheses.
Any exceptional legacy transition needs a separately reviewed migration and
synthetic replay before hosted staging.

The preflight is an inventory, not acceptance. It does not send a provider
request or alter a study. Publication and live money remain disabled.
