# Authorization Engine — Manual Test Plan (REPL Playbook)

Copy-paste these commands into the REPL (`node ./dist/index.js repl`) to
reproduce each authorization-engine test case end to end. Each section is
self-contained: it sets up its own fixtures or assumes the previous section's
state, as noted at the top.

The four cases:

1. **Org-scoped admin** — an `org_super_admin` at a church can fully manage
   that church's people/groups/events, but cannot touch siblings.
2. **Group-leader isolation** — a `group_leader` only sees and manages the
   group(s) they lead, not other groups in the same church.
3. **Field-level permissions** — a `group_leader` with restricted field
   permissions cannot see/edit hidden fields (e.g. `phone`, `email`).
4. **District pastor aggregation** — a `district_pastor` can see aggregated
   data across all churches under their district. *(Pending: backend cross-org
   aggregate not yet implemented; see notes at the end.)*

> **Pre-flight**
>
> ```sh
> # In one shell, run the backend (must have AUTHORIZATION_ALLOW_IMPERSONATION=true):
> cd brchms-backend && npm run develop
>
> # In another, build + start the CLI REPL:
> cd brchms-authz-cli
> npm run build
> node ./dist/index.js login --email <admin>@<example.com>
> node ./dist/index.js repl
> ```

---

## 0. Seed organizational hierarchy

Three regions, two districts each, two churches each (12 churches total).
Adjust names if you already have orgs. Save the documentIds you'll re-use.

```text
# Organization types — seed once if your environment doesn't have them yet.
# `org create --type <name>` resolves these names via /api/organization-types.
org types list
org types create -n region   -d "Top-level region"
org types create -n district -d "District under a region"
org types create -n church   -d "Local church"

# Regions
org create --name "Region North" --type region --code RGN-N
org create --name "Region South" --type region --code RGN-S
org create --name "Region East"  --type region --code RGN-E

# District under Region North (replace <RGN-N-DOC> with the documentId from output above)
org create --name "District N1" --type district --code DST-N1 --parent <RGN-N-DOC>
org create --name "District N2" --type district --code DST-N2 --parent <RGN-N-DOC>

# Churches under District N1
org create --name "Church N1A" --type church --code CHR-N1A --parent <DST-N1-DOC>
org create --name "Church N1B" --type church --code CHR-N1B --parent <DST-N1-DOC>

# Verify the tree
org tree RGN-N
org descendants RGN-N
```

## 1. Seed users and roles

```text
# A platform-wide super admin already exists (the login above).
# Create a per-church org_super_admin for Church N1A:
user create --email super.n1a@example.test --password 'TestPass!23' --firstname Super --lastname N1A
assign super.n1a@example.test org_super_admin -o CHR-N1A

# Create a group leader (will be assigned to a group later in case 2):
user create --email leader.n1a@example.test --password 'TestPass!23' --firstname Lead --lastname N1A
# Role assignment happens after the group exists in case 2.

# Create a district pastor (case 4):
user create --email pastor.n1@example.test --password 'TestPass!23' --firstname Pastor --lastname N1
assign pastor.n1@example.test district_pastor -o DST-N1

# Confirm role assignments:
assignments super.n1a@example.test
assignments pastor.n1@example.test
```

## 2. Seed people, groups and events under Church N1A

```text
# A few people (these belong to the global people store; org membership is via
# group-membership in this domain model):
person create --firstname Alice --surname Smith   --email alice@example.test  --phone 0240000001
person create --firstname Bob   --surname Brown   --email bob@example.test    --phone 0240000002
person create --firstname Carol --surname Carter  --email carol@example.test  --phone 0240000003
person list --page-size 10

# Two groups under Church N1A. (Group-to-org linkage is via the group's org
# field — exact field name depends on the backend schema; supply via --file
# if the helper flag does not cover it.)
group create --name "Choir N1A"   --type ministry --day Sunday   --start 09:00 --end 11:00
group create --name "Youth  N1A"  --type youth    --day Saturday --start 16:00 --end 18:00
group list --page-size 10

# Memberships
group-member create --person <ALICE-DOC> --group <CHOIR-DOC> --status active --role leader
group-member create --person <BOB-DOC>   --group <CHOIR-DOC> --status active --role member
group-member create --person <CAROL-DOC> --group <YOUTH-DOC> --status active --role leader

# Events
event create --name "Choir rehearsal" --group <CHOIR-DOC> --start-date 2025-12-01 --start-time 19:00
event create --name "Youth hangout"   --group <YOUTH-DOC> --start-date 2025-12-02 --start-time 16:30
event list --populate group --page-size 10
```

---

## Case 1 — Org-scoped admin can act inside the church only

**Expected:** `super.n1a@example.test` can list/edit Church N1A's people,
groups, and events, but **cannot** mutate resources owned by Church N1B.

```text
impersonate super.n1a@example.test

# Should succeed:
self-test -e api::group.group     -a read
self-test -e api::group.group     -a update
self-test -e api::group-event.group-event -a create
group list

# Should fail / be denied (sibling church):
self-test -e api::group.group -a update -o CHR-N1B
test cross-org --entity api::group.group --target-org CHR-N1B --action update

unimpersonate
```

## Case 2 — Group-leader isolation

**Expected:** `leader.n1a@example.test` (assigned as leader of `Choir N1A`)
sees and edits only the choir group; the youth group is invisible/denied.

```text
# Assign the leader to the choir group:
assign leader.n1a@example.test group_leader -o CHR-N1A
# (If your backend supports group-scoped role assignments, replace the org
# scope above with the group documentId; otherwise the role's logic should
# narrow to groups the user leads via group-membership role=leader.)

impersonate leader.n1a@example.test
group list                                     # expect: only "Choir N1A"
group get <CHOIR-DOC>                          # ok
group update <CHOIR-DOC> --description "Updated by leader"   # ok
group get <YOUTH-DOC>                          # expect: 403/404
group update <YOUTH-DOC> --description "nope"  # expect: denied
unimpersonate

# Re-impersonate the org admin to confirm the description change persisted:
impersonate super.n1a@example.test
group get <CHOIR-DOC>
unimpersonate
```

## Case 3 — Field-level permissions

**Expected:** with field-permissions denying `email` and `primary_phone` on
people for the `group_leader` role, the leader sees those people but the
restricted fields are masked.

```text
# Update the role to deny those fields. Open the role editor or use:
role get group_leader
# Edit field permissions: deny read+write on api::person.person -> email, primary_phone
# (use `role update group_leader --file path/to/role.json` if your role.ts
# supports it; otherwise edit via the backend admin UI.)

impersonate leader.n1a@example.test
person list                # email + phone columns expected to be empty/masked
person get <ALICE-DOC>     # email + phone fields should be missing or null
unimpersonate
```

## Case 4 — District pastor aggregation *(pending backend work)*

**Goal:** `pastor.n1@example.test` should be able to read aggregated stats
(member counts, event counts) for every church under District N1, even
though they are not directly assigned to each church.

**Status:** the cascade-to-descendants scenario already works for plain
read/list (`scenarios/cascade-to-descendants.yaml`), but the cross-org
aggregate query path (e.g. `/api/authorization/aggregate`) is not yet
implemented in the backend authorization service. When it lands, the
playbook update is:

```text
# (planned)
impersonate pastor.n1@example.test
group list --page-size 100   # expect groups from CHR-N1A and CHR-N1B
event list --page-size 100   # likewise
# new endpoint, TBD:
# diag aggregate --district DST-N1 --metric member-count
unimpersonate
```

Track the corresponding scenario stub at
[src/modules/authz/scenarios/district-pastor-aggregate.yaml](src/modules/authz/scenarios/district-pastor-aggregate.yaml).

---

## Cleanup

```text
# Reverse-order delete to avoid FK errors:
event   delete <CHOIR-EVENT-DOC> -y
event   delete <YOUTH-EVENT-DOC> -y
group-member delete <MEMBERSHIP-DOC> -y     # repeat for each
group   delete <CHOIR-DOC> -y
group   delete <YOUTH-DOC> -y
person  delete <ALICE-DOC> -y
person  delete <BOB-DOC> -y
person  delete <CAROL-DOC> -y
user    delete leader.n1a@example.test -y
user    delete super.n1a@example.test  -y
user    delete pastor.n1@example.test  -y
org     delete CHR-N1A -y
org     delete CHR-N1B -y
org     delete DST-N1  -y
org     delete DST-N2  -y
org     delete RGN-N   -y
org     delete RGN-S   -y
org     delete RGN-E   -y
```
