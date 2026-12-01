# SaitoScan

SaitoScan is an optional server-side Saito module. It imports block files into
PostgreSQL, follows Core's selected chain, and serves a standalone explorer at
`/scan`. Transaction flows use server-rendered D3 Sankey diagrams. The fork view
loads Three.js from the same server. Ordinary navigation and graph tables work without
JavaScript.

## Run on a node

1. Install Node dependencies from the checked-in lockfile. Provision a PostgreSQL
   database whose application role can create the `saitoscan` schema. Supply
   the connection through Admin → Modules → SaitoScan PostgreSQL, or set
   `SAITOSCAN_DATABASE_URL` or standard PostgreSQL settings including `PGDATABASE`.
2. Set the chain network name in Admin or `SAITOSCAN_NETWORK` to a stable name for this chain incarnation, such
   as `laptop-dev-1`. Use a fresh name after a testnet genesis reset. The live
   module also accepts `options.scan.network`. The CLI accepts `--network`.
3. Enable `scan/scan.js` in the server's `core` module list (Admin → Modules →
   Scan → Server) and start the node normally. The module initializes its
   schema and starts indexing `blocks/` under the node's storage directory.
   Open `/scan/status` for progress, the observed Core tip, and the published tip.
   Use Admin → Modules → SaitoScan registry public key to select or clear a
   registry for username lookup.

In the PostgreSQL panel, enter a database URL such as
`postgresql://db.example.com:5432/saitoscan?sslmode=verify-full`, a username,
and a chain network name. For a Unix socket, use
`postgresql:///saitoscan?host=/run/postgresql&port=5432`. Test connection
checks the login. Save checks it again and records it for the next node
startup. A blank password retains the saved password for the same login and
endpoint. Select **Clear saved password** for a passwordless login.
The running indexer finishes against its current database. New CLI invocations
use the saved settings immediately. Admin settings take precedence over
the environment and are stored in an owner-readable file under
`data/scan-private/`. A different database starts with its own indexed state.

To serve the explorer at the node’s root URL, select **SaitoScan** under
**Admin → Overview → Home** and restart the node. SaitoScan is also a home
choice during setup when enabled on the server. Explorer links and API
endpoints keep their `/scan` URLs.

With the connection and network saved in Admin, start the node from `node/`
with `npm start`. The node and ingestion CLI both read the saved settings
directly. Visitors can open `/scan` and its read-only API anonymously.
Operators use the authenticated `/admin` page to change settings.

For a PostgreSQL role already configured on the laptop, an example CLI session
from `node/` is:

```sh
export PGDATABASE=saitoscan
export SAITOSCAN_NETWORK=laptop-dev-1
node mods/scan/scripts/ingest-blocks.js migrate
node mods/scan/scripts/ingest-blocks.js run --source /mnt/archive/blocks --recursive
node mods/scan/scripts/ingest-blocks.js status
```

`migrate` also prepares the schema for an import before the first server start.
`import --source DIR` records files independently of a live node. `verify`
walks the headers already in PostgreSQL using the tip last observed from Core.
`run` performs both steps. Append `--progress jsonl` for machine-readable
progress on stderr. The final JSON report goes to stdout. Exit 2 indicates a
partial result such as a missing parent, unreadable file, or absent Core tip.

### Sleep, shutdown, and restart

Keep PostgreSQL's data directory on persistent storage. After a VM reboot,
start PostgreSQL and Saito with the same database and network settings.
SaitoScan rediscovers local files and resumes from committed file digests and
ancestry checkpoints. After a long pause in the running process it schedules
another disk pass. Failed connections retry while the module is enabled.
To resume an interrupted external archive import, repeat its command; moving
or duplicating a file cannot duplicate the indexed transaction occurrences.
Ancestry and current financial state have separate coverage indicators.
The live module attempts a native balance checkpoint on startup and every
15 minutes. If Core advances while the snapshot is captured, the module retries
on a later poll. The rich list indicates when a matching Core snapshot supplies
balances. The Mempool page samples this node every 15 seconds. Up to 2,000 recently
departed signatures remain searchable in memory for one hour after their last
observation. Restarting the node begins a fresh mempool sample.

To back up the index while the node is running, use PostgreSQL's connection
settings and `pg_dump -Fc -n saitoscan -f saitoscan.dump "$PGDATABASE"`.
To recover into a fresh, empty database, run
`pg_restore --exit-on-error -d "$RECOVERY_DATABASE" saitoscan.dump` with a
role that can create the schema and restore its ownership. Point the module at
that database using the original network name. Compare the published hash,
height and coverage at `/scan/status` after the startup pass. Keep a separate
copy of any original block files you intend to replay.

### Design and acceptance targets

Build a dedicated public blockchain explorer with PostgreSQL, complete indexed
output history, and an linked D3 Sankey transaction-flow view. It runs as a
server-side Saito module and serves ordinary HTML and HTTP JSON without loading
`saito.js` in the visitor's browser. Regular nodes retain the existing Explorer as
a lightweight diagnostic tool.

## Product requirements

- PostgreSQL is the production database. Use PostgreSQL for development and
  integration tests too; a second SQLite implementation is outside this scope.
- Retain every indexed transaction occurrence and output, including spent outputs,
  outputs outside the genesis period, and observed competing branches.
- On every server startup, automatically index the blocks already present in
  the node's block directory and reconcile them with Core's selected chain.
- Show historical state at a selected block and current state at the indexed tip.
- List active UTXOs and NFT holdings, including those controlled by script addresses.
- Visualize output creation, consumption, splitting, merging, and ATR succession.
- Browse locally observed pending transactions, top SAITO accounts, and token
  and NFT directories with rich lists and address-filtered transfer histories.
- Resolve usernames through the registry selected in Admin when configured.
- Inspect published NFT content and locking scripts as static records. Keep
  transaction messages out of the index except for the projections below.
- Report missing history and uncertain state explicitly. Full history means all
  available history has been indexed; it cannot reconstruct unavailable blocks.

## Transaction data and static inspection

Ordinary transaction pages, exports, and the pending feed expose structural
fields only. These include headers, transaction type, signature, timestamps,
size, slips, routing hops, fees, NFT tuples, script hashes, and Core state effects.
Input and output grids show direction, index, address, slip type by name, block
id, and amount. Expand **Details** beneath a slip for its tx ordinal, slip index,
UTXO key, spent block hash, spent ordinal, spent index, containing block hash,
and containing ordinal. Unknown spend coordinates can reflect incomplete index
coverage. Pending outputs have no confirmed block coordinates.

During ingestion or backfill, extract the following additional records from
available confirmed or fork block bodies for the dedicated inspectors:

- **NFT inspector.** Tie each record to the logical NFT ID and exact mint or update
  occurrence. Show the tuple, creator, custody, quantity, and history alongside
  published title, description, ticker, collection identifier, and a manifest of associated content with field
  name, format, byte length, and digest. Show published text and embedded code
  (including JS, CSS, or markup) as escaped, readable source; identify binary or
  externally referenced content by descriptor. Link any published access script
  and distinguish it from a script controlling the custody output. Distinguish
  creator-supplied metadata from Core-derived facts. Expose the source occurrence
  for each version, support comparing versions, and allow lookup of NFTs that
  contain the same content digest. Label a digest match with its exact scope.
- **Script inspector.** Search by address, hash, or opcode. Show controlled SAITO
  and NFTs, funding and spending occurrences, and the witness-free locking source
  when revealed. Recover source from a published locking script or the matching
  P2SH spend entry. Strip witness keys recursively, compute the script hash
  using Core’s serialization, and verify it against the committed address before attaching the
  source. Display the formatted tree, opcodes, operands, and hash-match evidence.
  Compare two published scripts side by side and highlight changed conditions.
  A hash-only output still has a page marked “source unavailable.” Identify
  NFT application access scripts by provenance and computed hash; only label
  them as custody locks when the output address establishes that relationship.

Inspection is read-only. Render code as inert text, bound decoding and display
sizes, and label omitted or unavailable material. Never execute an NFT, evaluate
a spend, load remote resources, or expose witness values. Index only the listed
fields from the associated object. Discard unrelated message fields, embedded
raw transactions, and the enclosing message after extraction, including during
ATR processing. No raw blocks, raw transactions, arbitrary message JSON, or
witnesses enter Scan storage, queues, logs, exports, or public APIs. Backfill may
read operator-supplied archives transiently. Missing source remains explicit.
Marketplace pricing, media playback, and general application-action decoding are
outside this release.

## Runtime and module ownership

- `scan.js` extends `ModTemplate` and owns initialization, block/reorganization
  integration, indexing coordination, and HTTP route registration.
- Substantial logic lives in meaningful local files under `lib/`, including
  database access, indexing, output history, NFT accounting, and genesis-window
  interpretation. Page markup uses `.template.js` helpers under `lib/ui/`.
- Page requests read indexed data. They do not scan raw blocks, invoke consensus
  processing, enumerate the complete live UTXO set, or wait for peer discovery.
- Build a dedicated browser entry for search enhancements and Three.js. It must
  not import the Saito browser bootstrap, wallet, or NFT execution components.
- Core page content, navigation, search submissions, and pagination work with
  JavaScript disabled. The graph has an equivalent HTML list/table.
- Start within the existing Node process and HTTP server. A separate indexer or
  web process is an operational option later, not an initial prerequisite.
- Do not enable Scan on ordinary nodes. Do not make the old Explorer a dependency
  or give either module permission to prune the other's database.

Existing Explorer parsing, formatting, accounting, and visualization code can be
adapted after checking its assumptions. Avoid copying its entire module or using
its selective/pruned address and transaction tables as the authoritative history.

## Identity and historical state

### Stable identifiers

- Namespace records by network identity and chain incarnation. A reset test
  network must not silently merge into an earlier chain's history.
- A block occurrence is identified by its hash.
- A transaction occurrence is identified by block hash plus consensus ordinal.
  Store vector position separately where it differs from the consensus ordinal.
- An output occurrence is identified by creating transaction occurrence plus
  output index. Retain its protocol UTXO key as a searchable field.
- Signatures and UTXO keys are lookup indexes, not sufficient globally unique
  occurrence identifiers. ATR can reuse signatures; forks need separate records.
- A logical NFT ID is separate from each custody tuple occurrence and its quantity.

### Independent state dimensions

Every output response must distinguish these fields rather than collapse them
into one ambiguous `valid` flag:

| Dimension | Values or meaning |
| --- | --- |
| Branch | Longest chain, competing, or membership unknown at the selected snapshot |
| Validation evidence | Core validated, structurally decoded only, or unknown |
| Lifecycle | Unconsumed, consumed by transaction, superseded by ATR, protocol removed, or unresolved |
| Genesis window | Inside, outside, not yet created, or unknown at the selected block |
| Asset role | SAITO output, NFT custody, NFT quantity/identifier component, or other protocol role |
| Control | Public key or script address; independent of asset role |
| Availability | Available, conditionally locked, unavailable, or unknown |
| Evidence | Source, observed/indexed height, reconciliation state, and coverage gaps |

A competing block can still satisfy the consensus rules. Outside the genesis window does not
mean historically invalid, spent, or physically deleted. A script-controlled
output can be an active UTXO while its spending conditions are unknown.

### Genesis period

The Blocks table shows two independent indicators. **LC** reports membership
in the longest chain at the selected snapshot. **On chain** reports whether
the block height is within that snapshot's genesis period. Each uses a green
dot for yes, a red dot for no, and a gray dot when the index lacks evidence.
**Value** sums the SAITO in all transaction outputs in the block, including
change and SAITO custody deposits.
Bound quantities and identifiers contribute no SAITO. A header without an
indexed body shows an unknown value, while an indexed empty block shows zero.

Use the effective genesis period `G` for the selected network/rules version and
reference block `H`. Do not hardcode 80,640. Current Core sets the genesis block to
`max(H - G, 1)` and balance snapshots exclude output heights below `H - G` using
saturating subtraction. For positive block heights the lower boundary is inclusive.
Verify these boundaries against the deployed Core version before implementation.

For a normal positive-height output created at `C`, the window label after block
`H` is inside when `max(H - G, 1) <= C <= H`. This is a display/window predicate,
not a substitute for Core's spend-validity rules. Under unchanged `G`, it first
becomes outside at `H = C + G + 1`. ATR selection and physical file pruning are
separate processes and must have separate events and labels.

- Scan labels a transaction occurrence **off chain** when its containing block
  is more than one genesis period old. For inclusion height `B` and reference
  height `H`, the label applies when `H - B > G`. The transaction and its
  indexed outputs remain searchable in PostgreSQL after crossing this boundary.
- Input rows show the source output's age/window state against the appropriate
  pre-transaction state; also provide the post-block historical view.
- Output pages show current status, status at a chosen block, and actual renewal
  or removal events. Expected future boundaries are labelled projections.
- Every historical query is pinned to an `as_of_block_hash`. Height-only selection
  resolves to the hash of the longest-chain block at that height; branch selection is explicit.
- Record effective `G`, rules version, and relevant checkpoint effects. If these
  are unavailable for an interval, mark dependent historical state unknown.
- Retain historical records after the window advances. Do not delete them or mark
  them spent merely because their creation blocks have left the window.

## Active UTXO and NFT inventory

The default inventory is titled **Active UTXOs** and reports the block/hash at
which it was calculated. It includes unconsumed outputs on the longest chain within the
active window, with protocol exclusions applied and state reconciled to Core.
Show conditionally locked outputs, including script locks and locked stake, with
clear badges. This inventory does not promise that a visitor can spend an output.

Provide filters for holder/control address, amount, creation height, window,
availability, slip type, NFT ID/type/creator, and script control. NFT and script
filters can both apply to the same holding. A separate historical view includes
spent outputs, outside-window outputs, and explicitly selected forks.

NFT handling must follow the actual Core tuple and transaction rules:

- Group the bound quantity, custody, and bound identifier slips as one holding.
  Display NFT quantity and custody deposit separately, in their respective units.
- Identify ownership/control from the custody slip, not the creator or ID slip.
- Do not count bound NFT quantities as SAITO or list tuple components as three
  independently spendable assets.
- Track mint, transfer, quantity split/merge, removal, and ATR succession. Use
  structural/Core evidence; do not infer a sale from a transfer.
- Zero-deposit tuples require tuple-aware state tracking. Zero-valued slips are
  not inserted into the ordinary UTXO map, so absence there is not proof that an
  NFT does not exist or was spent. Unresolved cases must not be certified active.
- Detect script control from the encoded address using current Core rules; do
  not rely solely on the numeric `P2SH` slip-type label.

Address balances and NFT inventory must come from the same pinned indexed state.
The server's wallet inventory is not a chain-wide ownership database.

## Tokens, rich lists, and transfer navigation

The explorer displays native amounts in SAITO with eight decimal places.
One SAITO equals 100,000,000 Nolan. The UTXO amount filter accepts decimal
`amount_saito`; existing `amount` URLs still accept integer Nolan. CSV exports
name native amount columns with a `_saito` suffix. The v1 JSON API includes
the same decimal strings alongside its existing integer fields.

The SAITO transaction feed includes payments and protocol transactions. A
tracked NFT/token transaction appears there if it also has a positive native
input or output separate from its custody tuple. Address filtering applies
that test to the selected address. Block detail retains all occurrences
(`/scan/transactions?scope=all`). SAITO output totals include change.
NFT/token activity at `/scan/assets/transfers` shows quantities in asset units;
the custody deposit and transaction fee are denominated in SAITO.
Directory links appear when the selected ancestry contains an indexed asset.
The token directory lists the protocol type `token`; native SAITO has its
own rich list and activity.

Use a network-scoped asset ID in every link and query. Provide
one asset page for each logical NFT ID, including token-style NFTs
whose bound quantity can be split among holders. Index every recognized tuple,
including one-of-one NFTs and zero-deposit holdings. Names, tickers, and type
labels are searchable display fields; return distinct IDs for ambiguous matches.
Searchable tickers may come from published NFT metadata. Keep their provenance.

- **Directories and feeds.** Browse tokens and NFTs, latest mint occurrences,
  latest ownership transfers, and top assets by distinct holder count. Offer
  most-transferred NFTs and top mints by minted units over a displayed block
  range. Show counts and quantities in their own units. Count a split or ATR
  renewal separately from a mint. Rank collections by transfer count over that
  range where an explicit, issuer-scoped collection identifier is available.
  Show the membership basis and count distinct transaction occurrences.
- **Rich lists.** Provide global Top Accounts for SAITO and a paginated rich list
  for every NFT or token at the tip or a selected historical block. Aggregate
  active balances by controlling address, including script addresses. Rank by
  exact balance descending, then the bytes of the normalized address ascending. For SAITO,
  reconcile with address balance totals and break out locked and custody amounts.
  For NFTs and tokens, sum units across custody tuples. A one-of-one held by a
  single address has one row. Show the snapshot, holder count, units and each
  holder's percentage of total held units when coverage establishes the denominator.
  Mark incomplete rankings visibly. Each address links to its history for that asset.
- **Transfers.** Offer both network-wide and per-address transfers for each asset.
  Show each transaction occurrence once, with its block, time, event type,
  participating input/output addresses and amounts in the selected asset's units.
  Label mint, transfer, split/merge, and ATR effects; retain off-chain history.
  In transactions involving several addresses, show evidenced participants and
  their changes without inventing a pairwise payment allocation.
- **Following a token.** From a holder's filtered history, opening a transaction
  and selecting any sender or recipient opens that address's history for the same
  asset. Include the asset ID and pinned block hash in real HTML links, pagination,
  graph participant links, exports, and corresponding API links. Shared URLs,
  reload, and browser Back reproduce the view with JavaScript disabled. Starting
  a new address query resets its cursor. Provide an explicit “All assets” link.
  For example, `/scan/asset/T/transfers?address=B&as_of_block_hash=H` lists
  B's transactions for asset T. A transaction detail link carries
  `?asset=T&as_of_block_hash=H`. Selecting sender A on that page leads to
  `/scan/asset/T/transfers?address=A&as_of_block_hash=H`.

## Mempool

Publish a paginated view of this node's latest successful mempool observation.
Capture outside the HTTP request path. Explorer already uses `getMempoolTxs()`;
verify its cost and use a bounded Core feed if full snapshots exceed the budget.
Show observation time, node identity, signature, type, and available structural
inputs, outputs, and fees. Link signature search to both pending observations
and indexed occurrences. Once included, link to the exact matching block
occurrence. Disappearance alone means “no longer observed”; after a reorg, show
pending again only on fresh mempool evidence. Label stale or failed samples.
Keep pending data out of confirmed balances, rankings, and transfer counts.

## Optional registry names

Admin lets an operator select, change, or clear the registry used by Scan.
Use that server-side selection for identifier-to-key search and batched reverse
lookup of public keys in address pages, rich lists, and transaction participants.
Keep the full key available and retain the key, asset, and snapshot in links.
Display the source registry and lookup time. Current names on historical pages
are labelled as current unless the registry supplies historical evidence.
Namespace cached results by registry identity, expire them, and invalidate cached
annotations on a provider change. With no selection, use keys alone. If the selected service
is unavailable, retain working key-based navigation and report name lookup
availability. Use Registry's service interfaces. An authenticated Admin setting
and provider-specific lookup are companion work where the existing UI or service
selects a default peer instead. Public search cannot change the selected registry.

## D3 Sankey transaction flow

Transaction and output pages open with a left-to-right Sankey diagram of the
transaction. The transaction page has separate **Transaction details** and
**Inputs/Outputs** sections. Both start collapsed. Following the slip pagination
link opens Inputs/Outputs on the next page. On an individual output page, the
output details follow the transaction disclosure. The dedicated flow page can expand one or two hops.

Transaction bars show the block height inside the bar and link to the exact
transaction occurrence. Each slip uses its public key’s Saito identicon color.
Incoming streams blend into the sender’s color at the transaction, and outgoing
streams blend from that color to the recipient’s. An unindexed endpoint uses
the neutral color. Stream width represents SAITO value, including the custody deposit
for grouped NFT slips. Input streams identify the input owner and outgoing
streams identify the transaction sender (the first input). Labels use registry
names when available and retain the full address in the tooltip. Outputless
non-financial transactions use a four-pixel translucent green stream.

### Graph meaning

- Output nodes connect into transaction nodes; transaction nodes connect to newly
  created outputs. Expanding a node follows its creating or consuming transaction.
- A split is one consumed output feeding a transaction with multiple outputs. A
  merge is multiple consumed outputs feeding a transaction with fewer outputs.
- Do not connect each input directly to selected outputs or imply an exact coin
  allocation, change address, or common owner that the transaction does not prove.
- NFT tuples have a grouped node with a quantity label and a separate deposit
  label. A technical toggle reveals the component slips.
- ATR succession is a distinct dashed connection/event, including many-to-many
  groups where Core aggregates holdings. It is not labelled as a user payment.
- Protocol issuance, payouts, fees, and removals use distinct event markers and
  type-aware accounting; they are not forced into an ordinary payment equation.
- Outside-window outputs remain visible with an age/window badge. Branch and
  lifecycle differences use shapes/labels as well as color.

### Interaction and appearance

Stream labels and slip nodes link to the indexed slip or address. Transactions
link to their detail pages. The diagram, details disclosures, and expansion
links work without JavaScript. Wide diagrams scroll horizontally.

### Bounded loading

- Load Three.js only on fork views. Fetch bounded graph neighborhoods from the
  database; never download the full transaction graph to the browser.
- Proposed initial defaults: one transaction neighborhood, up to 100 graph nodes;
  maximum 500 nodes per request and 1,000 visible nodes. These are tunable budgets,
  not permission to silently omit outputs from high-fanout transactions.
- Show collapsed groups with exact counts, continuation cursors, and explicit
  `truncated`/`has_more` flags. Every input/output remains reachable in the table.
- Bound traversal depth, database time, and response size; cache by snapshot and
  query.

## PostgreSQL design

PostgreSQL is required when Scan is enabled. Production must fail visibly if it
cannot use the configured database; no silent SQLite fallback or reset. The local
tree contains a PostgreSQL adapter and external-database work, but its complete
framework integration must be verified before treating it as an available API.
Prefer that integration once confirmed; keep SQL and migrations owned by Scan.

Proposed records:

| Relation | Purpose |
| --- | --- |
| `networks` and `rule_epochs` | Chain identity, effective rules and genesis periods |
| `blocks` | Header metadata, parent, observed validation evidence, branch information |
| `transactions` | Occurrence identity and allowlisted structural fields only |
| `inputs` | Input slips, resolved source occurrence, resolution evidence |
| `outputs` | Immutable output occurrences and protocol UTXO keys |
| `output_events` | Consumption, renewal, protocol removal, and related evidence |
| `output_state_intervals` | Derived state over branch-aware historical intervals |
| `nft_tuples` and `nft_events` | Tuple membership, logical IDs, quantities, ownership changes |
| `script_addresses` | Script-address/hash identities and structural activity |
| `assets`, `asset_events`, and `asset_participants` | Stable IDs and typed events indexed by asset, occurrence, address, and branch |
| `holder_balances` | Per-asset and per-address totals with historical intervals and a current balance ranking index |
| `inspection_records` | NFT manifests, allowed static source, and witness-free script trees with digests and occurrence provenance |
| `mempool_observations` | Bounded node-local samples with observation generation, timestamp, and freshness |
| `address_activity` | Incoming/outgoing amounts and distinct protocol adjustments |
| `chain_revisions` | Committed indexed tip, projection revision, and reorganization lineage |
| `import_runs` and `import_files` | Run parameters, decoder version, file fingerprints, committed outcomes, and retryable failures |
| `ancestry_checks` and `ancestry_members` | Core anchor, contiguous verified height/hash pairs, next parent, and completion or gap |
| `index_checkpoints` and `coverage_ranges` | Restart positions, verified coverage, gaps/errors |
| `state_snapshots` | Reconciliation checkpoints and aggregate historical state |
| `schema_migrations` | Explicit ordered migration history |

Implementation constraints:

- Use composite uniqueness/foreign keys based on occurrence identity. Do not
  deduplicate by signature or globally by UTXO key.
- Store unsigned protocol integers, including u64 amounts/quantities/heights, as
  exact `NUMERIC(20,0)` with range checks; use sufficient precision for aggregate
  totals. Internal surrogate IDs can use `BIGINT`. Reject fractional inputs before
  SQL conversion. Serialize protocol integers as decimal strings in JSON.
- Store hashes/keys as validated fixed-length bytes or consistently normalized
  encodings. Preserve exact address bytes, with base58 as a display encoding.
- Index parent/hash/height, signature, UTXO key, resolved spend links, address and
  creation order, NFT ID/control, and active-state predicates.
- Maintain a fast current-state projection plus replayable historical events;
  avoid full history scans for current inventory requests.
- Commit each block's occurrence facts atomically. The live publisher commits
  its derived state and tip together. Directory imports can concurrently add
  facts and prepare historical projections without taking ownership of the tip.
- Use one publisher per network and chain incarnation for visible chain state.
  Allow concurrent fact writers under the online import contract below. Bound connection pools and queries;
  use parameterized SQL and cursor pagination. Partition only after measurements
  justify the operational and uniqueness-constraint complexity.
- Test migrations, backup/restore, and interrupted ingestion using real PostgreSQL.
  Restore structural history and permitted inspection records together.

PostgreSQL `BIGINT` is signed, while `NUMERIC` provides exact decimal storage;
see the [official numeric type documentation](https://www.postgresql.org/docs/current/datatype-numeric.html).

## Ingestion and correctness

1. Observe new blocks and Core chain decisions; extract structural records and
   permitted inspection fields into durable staging before the source can be pruned.
2. Resolve input provenance against the appropriate branch, without assuming the
   longest-chain block at a height is the correct source for a side branch.
3. Apply Core-compatible output effects, NFT grouping, and genesis-window state.
   ATR synthetic inputs require special handling: their amounts/keys may not match
   the original output literally. A signature match alone is not sufficient.
4. Commit each live state transition and its checkpoint atomically, referencing
   complete block facts. Duplicate delivery must produce no duplicate outputs,
   balances, or NFT quantities.
5. Reconcile at a pinned tip against Core's relevant state. Record scope and gaps;
   a balance-only snapshot cannot certify all NFT and script inventory.
6. On reorganization, reverse old-branch effects and apply the new branch before
   publishing the replacement revision. Retain both branches' historical facts.

Live capture must cover every transaction type rather than depend solely on
application confirmation callbacks. Ingestion must not perform heavy historical
work on the consensus path. Backpressure, missed events, or PostgreSQL failure
must stop advancement of the advertised indexed tip and trigger catch-up; they
must not silently lose history.

Backfill uses the same normalization and projection logic as live ingestion,
with resumable checkpoints and bounded batches. Header-only files give block
metadata, not complete transaction history. Missing bodies, parent branches,
unsupported binary formats, and unknown rule epochs remain explicit gaps.

Archive parsing does not prove consensus validation. Mark imported evidence
appropriately until validated/reconciled. Retained structural records support
normal projection rebuilds, but new payload-dependent features or independent
full revalidation would require access to original external archives.

### Automatic disk indexing during initialization

On every startup of an enabled Scan server, `scan.js` calls
`super.initialize(app)`, opens the PostgreSQL index, and enables durable capture
of live blocks and reorgs first. Resolve the local block directory from node
storage (currently `path.join(app.storage.data_dir, 'blocks')`). Before returning
from initialization, start or resume a background ingestion run for that
directory. It uses the CLI's directory reader, occurrence writer, checkpoints,
and verifier. A fresh database, a quiet node, and a restart with an existing
index all take this path. No incoming block, page visit, or CLI invocation is
needed to trigger it.

Enumerate all supported local block files, including old blocks and competing
branches. On restart, rediscover the directory so files copied in while the node
was stopped are included. Reuse completed file fingerprints and retry unfinished
work. If Core prunes a file during the scan, retain previously committed facts,
record any missing coverage, and continue. Concurrent live delivery or a CLI
import of the same block produces one set of occurrence records.

Read the existing Core tip even if the node receives no new blocks. Once local
discovery finishes, verify backward from that tip using the publication rules
below. If Core is still initializing, commit available disk facts and retry tip
acquisition automatically. Keep the node and explorer responsive during the scan.
Expose the startup run ID, phase, counters, and gaps in the server log and on
`/scan/status`. Report an empty directory as scanned with zero files and an
unreadable directory as a retryable error. Report verified coverage separately
from scan completion, especially on pruned nodes.

### Directory ingestion CLI

The Node command runs from `node/` against the same PostgreSQL Scan
schema as the module. One invocation imports a directory, verifies ancestry,
and reports publication of the eligible history:

```sh
node mods/scan/scripts/ingest-blocks.js run \
  --source /srv/saito/archive/blocks --recursive --network mainnet
```

| Command | Operator contract |
| --- | --- |
| `run [--source DIR]` | Use the configured local block directory by default. An explicit source selects an archive. Commit available facts, then reconcile against a pinned tip. Repeating the command discovers new files and resumes incomplete work. |
| `import --source DIR` | Import facts only. Useful while a live publisher or trusted tip is unavailable. |
| `verify` | Walk the stored block graph from the latest committed Core-selected tip. Recheck after filling a gap without rereading the directory. |
| `status --run-id ID` | Report committed counts, anchor, coverage, publication state, and next missing hash. |

Resolve the network selector to exactly one configured chain incarnation. Reject
an ambiguous selection and print the resolved identity in the run summary.
Read PostgreSQL credentials through the configured connection or environment.
Check schema compatibility and target identity before writing. The command needs
neither a node wallet nor a peer session. Source files are read-only. Schema
migrations are a deployment step and never run implicitly during an import.
An archive alone cannot establish its network for disconnected fragments. Keep
such provenance unconfirmed until a link or trusted network record establishes it.

**1. Discover and decode.** Stream regular block files in arbitrary order, with
optional recursive traversal. Use the existing Explorer filename and directory
handling as a reference. Its SQLite command, header-only reader, and safe-JS-integer
limit do not satisfy Scan's full-body and exact-integer requirements. Use the
deployed Core serialization rules via a side-effect-free decoder shared with
live ingestion. Check bounds and complete consumption, derive the header hash,
compare filename hash and timestamp, and verify a full body's transaction
commitment using the applicable Core rules. Decode actual transaction ordinals,
inputs, outputs, NFT tuples, and allowed inspection fields before discarding raw
bytes. Identify header-only or ambiguous empty bodies explicitly. A valid header
can establish an ancestry link even when transaction coverage is missing.

**2. Commit facts and resume.** Read and fingerprint a stable file generation;
if it changes during reading, defer and retry. For correctness across replaced
files, use a content digest and decoder/projection version for completed work.
Size and mtime are discovery hints. Key block facts by network incarnation and
block hash, transactions by block occurrence and ordinal, and outputs by
transaction occurrence and output index. Key each event/participant by its
source occurrence and position/role. The live and archive paths use the same
keys and writer. In one short PostgreSQL transaction, insert or compare those
facts, record completeness/evidence, enqueue newly resolvable work, and
checkpoint the file. A repeated file or copied archive adds no financial
effects. A matching full body can enrich a header. A later header cannot
downgrade a full body. Quarantine conflicting facts with both provenances
instead of overwriting the committed version. Keep references to missing
parents or inputs unresolved and retry when their dependencies arrive.
Record a file failure independently after rollback and continue with other
files. A database failure stops the run. Completed facts survive either failure.

**3. Verify backward from the tip.** After import, pin the hash, height,
network incarnation, rules, and revision from Scan's last committed observation
of Core's selected chain. Report observation time and lag. Without a trusted
anchor, retain the import and report verification pending. Never elect the
tallest file, newest timestamp, or most common block in the directory.

At each step, take the expected height and hash, load the matching header,
check the derived hash and height, then follow its exact parent hash one height
back. Persist each bounded batch of proven members and its next expected parent
atomically. Stop at the configured genesis identity, a previously proven segment
joined by the same hash and height for this incarnation, or an explicit gap.
A zero parent is sufficient only at the expected genesis. Report a missing
parent, discontinuity, cycle, or identity conflict with its height/hash. Resume
from that boundary when repaired. Never jump a gap using a height match.

| Evidence at the pinned tip | Branch classification |
| --- | --- |
| Hash equals the proven ancestor at this height | Longest chain at this tip |
| Different authenticated header hash for the same network at a proven height | Competing block at this tip; retain its body and transactions |
| No proven height, incompatible network, or insufficient identity evidence | Unknown or quarantined, with reason |

Compute genesis-window age independently. With tip 110 and genesis period 10,
a proven ancestor at height 99 is **longest chain and off chain**. A known
sibling at 99 is **competing and off chain**. Height 100 is still inside the
window. Blocks newer than the pinned tip are outside the comparison. Report
ancestry, decoded-body coverage, and Core validation evidence separately.

**4. Publish while the node serves.** The CLI writes immutable occurrences and
run-scoped verification results. Only Scan's publisher changes visible longest-chain
membership, coverage, balances, and the advertised tip. Use row-level conflict
handling for shared occurrence keys, a small import connection pool, bounded
transactions, short lock timeouts, and backoff on contention. Decode files and
walk ancestry outside the publisher lock. Give the live queue priority and
throttle import work on lag. No table-wide lock, truncate, source move, or node
restart belongs in the import path.

Replay financial effects **forward** on proven ancestry from genesis or a
compatible, reconciled state checkpoint. Build newly covered historical ranges
in a private revision while clients read the published revision. Track the live
delta while building. Before attachment, the publisher reconciles the candidate
with the current revision, verifies the anchor still lies on its selected
ancestry and replays intervening effects as needed. Use a short transactional
compare-and-swap on the expected revision to expose the consistent result. Keep the final catch-up bounded and yield to pending live work. A
normal tip extension can reuse the verified prefix. On a reorg, preserve the
old anchor's evidence, reuse only the proven common prefix, and retry from the
new tip. A concurrent publication forces a recheck. A history-only attachment
increments the index revision while preserving the current tip. A body gap or
missing checkpoint effect limits state coverage even when ancestry is complete.
Readers retain one consistent snapshot throughout a request.

**5. Report progress.** Emit human-readable progress on stderr by default and
offer newline-delimited JSON via `--progress jsonl`. Report on a timer even
while waiting on locks or the publisher. Include run ID, phase, elapsed time,
files seen/imported/unchanged/header-only/failed, bytes read, blocks and
transactions committed, throughput, and retry count. During verification
include pinned tip, current height, oldest contiguous proven height, counts of
longest-chain/competing/unclassified blocks, and the first missing parent.
During publication report queued, replaying, published, or waiting for a new
anchor. Report counts while discovery is open; calculate a percentage only
when the denominator is known. Example progress for one run:

```text
run=42 import files_seen=810 full_added=600 headers_added=10 unchanged=198 failed=2 tx_committed=12740
run=42 verify tip_height=110 current_height=99 oldest_proven=99 longest=12 competing=2 unknown=4
run=42 partial published_range=99..110 body_gaps=1 next_parent_height=98 next_parent_hash=<hash> failed_files=2
```

End with the anchor hash, published revision, header/body/state coverage and
remaining gaps. Exit 0 for completion of the requested mode, 2 for partial
coverage, bad files or outstanding verification/publication, 1 for usage,
configuration or fatal database errors, and 130 after an orderly interrupt.
An import-only success promises only the requested file ingestion. On SIGINT,
finish or roll back the current transaction, flush progress, and print the run
ID. Rerunning with the same source/network reuses committed work; repeated
verification of identical evidence leaves the public revision unchanged.
Use a bounded publication wait and return the run ID for later status checks.

### Integration work that may cross module boundaries

Before implementing current-state certification, verify that supported Node/WASM
APIs expose a coherent tip-bound snapshot and the effects needed for:

- all output types, including NFT tuples with zero custody deposits;
- stake locks/unlocks, script-controlled holdings, and checkpoint removals;
- ATR origin/successor groups and precise removal reasons;
- committed reorganization results and effective genesis-period configuration.

Where APIs are missing, specify narrowly scoped read-only Core/WASM exports or
normalized event hooks as explicit companion changes. Use the existing Registry forward/reverse lookup and Explorer mempool reader as integration references. Do not duplicate consensus
logic in browser code or claim certainty from a generic UTXO-map boolean. These
are implementation dependencies, not requests to change consensus rules.

## Pages and HTTP contract

| Page | Required behavior |
| --- | --- |
| `/scan` | Latest indexed blocks/transactions, search, network and index health |
| `/scan/blocks` and `/scan/block/:hashOrHeight` | Paginated blocks, branch/window status, structural transactions |
| `/scan/mempool` | Local mempool, freshness and links to signature lookup. The existing `/scan/pending` URL also works. |
| `/scan/rich-list` | Holders, ranked by SAITO balance, with links to native-asset address history |
| `/scan/tokens` and `/scan/token/:assetId` | Token directory, asset details, holders and transfers |
| `/scan/asset/:assetId/holders` and `/scan/asset/:assetId/transfers` | Any token or NFT rich list and transfer feed; optional address filter on transfers |
| `/scan/nfts/mints`, `/scan/nfts/transfers`, and `/scan/nfts/top` | Latest activity and rankings with metric and range |
| `/scan/transactions` | All indexed transaction types with bounded filters |
| `/scan/tx/:signature` | Resolve one or multiple occurrences; never silently choose an ATR repeat |
| `/scan/transaction/:blockHash/:ordinal` | Exact occurrence, inputs/outputs, fees, graph, no message |
| `/scan/output/:blockHash/:ordinal/:index` | Complete output lifecycle and historical state |
| `/scan/utxo/:key` | Resolve protocol-key matches to exact output occurrences |
| `/scan/utxos` | Active inventory with asset, control, and state filters |
| `/scan/address/:key` | Balance components, complete activity, holdings and history |
| `/scan/nfts` and `/scan/nft/:id` | Catalogue, static inspector, version comparison, rich list and transfer history |
| `/scan/script/:address` | Static inspector, hash verification, comparison, holdings and spends |
| `/scan/flow/:blockHash/:ordinal` | Dedicated D3 Sankey investigation view |
| `/scan/status` | Startup disk-scan run, progress and errors, indexed/Core tips, lag, coverage, reconciliation and version |

Corresponding read-only JSON resources live under `/scan/api/v1/`. Include a
bounded `/graph` endpoint and explicit search endpoint with typed results.
Search handles ambiguity between public keys, script addresses, and NFT IDs by
returning typed matches rather than relying on byte length alone.

Pending responses carry a node-local observation generation and timestamp, with cursors pinned to that sample. Registry annotations carry their own lookup time.
Every chain-state API response includes network identity, `as_of_block_hash`,
`as_of_height`, `index_revision`, coverage, and applicable rules/window bounds.
The Blocks page provides **Older blocks** and **Newer blocks** links. Its API
returns `next_cursor` and `previous_cursor`. Each cursor carries the original
snapshot and a boundary ordered by descending height and ascending hash.
It remains usable after imports, body updates, and reorganizations. Blocks
backfilled within the snapshot can appear when paging across their position.
Open Blocks from the navigation to return to the latest tip.

Other lists use opaque cursors tied to the snapshot and filters. Default current-state
cursors invalidated by a reorganization return an explicit conflict response;
immutable retained historical snapshots can remain queryable. Queries outside
retained coverage return a coverage error, not an empty result presented as fact.

Never mix current balances with historical holdings in one response. A page can
offer both views, but each must identify its snapshot. A stale index remains
queryable with a conspicuous indexed-tip/lag indicator.

Basic CSV/JSON exports contain the same allowlisted structural fields and snapshot
metadata. Dedicated inspection endpoints expose only the fields specified for
each inspector. Public endpoints have request limits, query timeouts, and no
administrative indexing or node-control actions.

## Implementation plan

Build the directory importer as an early deliverable. Each stage below has an
observable completion condition.

| Stage | Implementation work | Ready when |
| --- | --- | --- |
| 1. Establish the data contract | Register the optional Scan module. Verify PostgreSQL transaction support and the standalone full-block decoder against Core-produced fixtures. Identify any missing read-only Core/WASM exports for tip, rules and effects. Create ordered migrations for occurrence keys, runs, checkpoints, ancestry and revisions. | A temporary PostgreSQL database accepts exact u64 values and preserves two different blocks at one height. A CLI process decodes a full fixture without initializing a wallet or starting a node. |
| 2. Ship directory import | Implement argument parsing, progress, streaming discovery and signal handling in `mods/scan/scripts/ingest-blocks.js`. Keep decoding, occurrence writes and historical reconciliation in module-local `lib/` files shared with the live path. Implement `import` and `status` first. | Shuffling, copying and reimporting a directory gives identical occurrence and asset-event rows. Replacing a header with a valid body enriches it once. A killed import resumes from committed work. |
| 3. Connect startup, live capture and tip verification | Enable live capture, start the local disk importer during server initialization, and read Core's selected tip. Implement the backward walk, gap checkpoints and revision-aware publisher used by startup and the CLI. Expose progress and coverage on the status page. | A quiet node indexes existing blocks automatically. The node can also add blocks, serve queries and reorganize during import. Verification reports longest-chain, competing and unknown records against a named tip without regressing the live tip. |
| 4. Reconcile financial history | Implement forward state replay, progressive input resolution and Core reconciliation for UTXOs, NFT tuples, scripts, ATR, removals and locks. Publish address activity, token transfers and rich lists at pinned snapshots. | Live-only, archive-only with a trusted anchor, and overlapping ingestion agree on occurrence history and asset balances for the same fully evidenced fixture. Incomplete evidence yields a coverage report. |
| 5. Deliver explorer workflows | Serve the HTML pages and read-only JSON/CSV resources. Add the independent pending feed, optional Admin registry selection, static NFT/script inspection, and bounded D3 Sankey flow view with a table fallback. | The acceptance cases below work through the public pages and API, including persistent asset filters across address links. |
| 6. Exercise an online deployment | Measure query latency, live lag, lock waits, WAL growth and throughput during a representative backfill. Tune batch and pool limits. Document invocation, partial results, resumption, backup and restore. | Complete the online recovery drill below on PostgreSQL and meet the agreed performance budgets while the website and live writer stay running. |

### Online ingestion acceptance drill

First, prepopulate the configured block directory with a known chain and a sibling.
Start Scan against empty PostgreSQL tables, with no CLI invocation, web requests,
or new blocks. Check that startup alone indexes every fixture and verifies it
against Core's existing tip. Stop the test node, add a previously missing file,
then restart. Verify that coverage grows while existing counts stay unchanged.
Repeat with a delayed Core tip to check automatic reconciliation, and with an
empty and an unreadable directory to check their distinct status reports.

1. Start the module, live writer, and a reader repeatedly fetching a pinned
   address balance and the index status. Import out-of-order files containing
   siblings, a repeated signature, duplicate files, a header-only block, a
   corrupt body, and a missing parent. Include a longest-chain ancestor older than
   the genesis period. Compare stored occurrence keys against the fixture.
2. Interrupt before a block commit and again immediately after one. Restart and
   overlap two imports with a live callback for the same block. Verify exact row,
   balance, transfer and holder counts. Re-run unchanged input and assert zero
   added occurrences, zero balance changes and no redundant public revision.
3. Extend the tip during the backward walk, then force a reorg between staging
   and publication. The old anchor remains auditable. At each published revision
   the selected tip, longest-chain heights, address history and balances all agree.
   Retain displaced facts. Check the height-99 and height-100 window example.
4. Supply the missing parent and full body and rerun. Check separate ancestry,
   body and state coverage. Confirm that a verified height can have incomplete
   transaction data, and that newly proven coverage becomes visible atomically.
5. Exercise a lock timeout, loss of database connectivity and an unavailable
   publisher. Check progress, exit status and a successful retry. Compare the
   final snapshot with a clean replay at the same tip. Verify source file
   digests, wallet, node configuration and live service availability throughout.

Supply charts and broader analytics can follow this foundation. Watchlists,
marketplace integrations, wallet actions, and script execution are deferred.

## Acceptance criteria

- Production starts with PostgreSQL or reports a clear configuration failure;
  it never silently writes to SQLite. Restarting resumes without duplication.
- Core pages work with JavaScript disabled. With JavaScript enabled, the browser
  does not fetch `saito.js`, initialize a Saito wallet, or open a Saito peer session.
- A 100-nolan input consumed into outputs of 60 and 39 plus a 1-nolan fee displays
  the complete split, the original output's consumer, and both successor outputs.
- A multiple-input payment graph preserves the transaction junction and makes no
  unsupported one-to-one allocation between inputs and outputs.
- With test `G=3`, a height-7 output is inside the window after height 10 and
  outside after height 11, while its creation and spend history remain queryable.
  Its creating transaction first displays **off chain** at height 11.
- Moving the historical selector returns the correct branch-aware state and
  window at each reference block, including before creation and after consumption.
- ATR keeps original and successor occurrences, identifies renewal separately
  from spending, and does not double-count value or NFT quantity.
- Repeated signatures, multiple ATR occurrences, and competing fork occurrences
  are independently addressable. A reorganization updates all current projections
  atomically and leaves orphaned history accessible.
- NFT quantity split/merge tests include multiple holders, zero deposits,
  script-held custody, and ATR. SAITO totals never include bound quantities.
- Script-controlled NFTs appear in both applicable filters but count once in
  holdings. No unknown script conditions are presented as immediately spendable.
- Missing archives, unresolved inputs, unknown rule versions, and incomplete Core
  evidence produce unknown/partial status, never an invented valid/spent result.
- A local pending transaction appears in search, leaves balances untouched, and
  links to its exact indexed occurrence on inclusion. Eviction, a failed sample,
  and reorganization each show the observed state accurately.
- Mint 100 token units to A, transfer 30 to B and 10 from B to C. The rich list
  reads A 70, B 20, C 10. From C's transfer open its transaction, follow B, then
  A. Each address shows all and only its activity for that token at the pinned
  snapshot, including after the genesis window advances. Check pagination,
  exported results, and a second token with the same ticker.
- Check the SAITO rich list against address totals. Test tied holders across
  pages, a script-held one-of-one, historical balances before a transfer, and
  recomputation after a reorg. Mint/transfer feeds and top lists agree with
  their stated metrics and exclude displaced occurrences at the new tip.
- Set a registry in Admin, search a username, and follow the labelled key from
  a holder row. Changing or clearing the registry removes old-provider labels.
  A registry timeout preserves address navigation and token filters.
- Inspect a published NFT with embedded code as escaped text and compare two
  versions. Inspect an unrevealed script, then its matching published source;
  compare its conditions with another script. A mismatched hash cannot supply
  verified source. Test witness stripping at every depth and confirm that
  unrelated message and witness sentinels never reach storage, logs, or public
  responses. Reopening either inspector never executes embedded content.
- PostgreSQL integration tests cover exact u64 values, fractional-input rejection,
  migrations, rollback, crash recovery, and backup/restore at a known indexed tip.
- High-fanout transactions and deep ancestry queries stop at configured budgets,
  show continuation controls, and remain fully inspectable through tables.
- Test graph interaction on desktop, touch, keyboard, reduced-motion settings,
  WebGL failure, and an agreed baseline mobile device. Proposed performance
  targets are p95 under 1 second for indexed page/API responses and under 2 seconds
  for a bounded graph query on an agreed production-sized dataset. Publish the
  dataset, hardware, concurrency, and measurements before claiming these targets.

## Implementation references

- [Existing Explorer design and behavior](../event/explorer/README.md)
- [SaitoScan directory CLI](scripts/ingest-blocks.js) and [block file reader](lib/ingest.js)
- [Node storage full-block loading path](../../lib/saito/core/storage-core.ts) and [Core block serialization and integrity checks](../../../rust/saito-core/src/core/consensus/block.rs)
- [Live chain and mempool sampling](lib/runtime.js)
- [Registry service and lookup implementation](../registry/registry.js)
- [Fork classification and historical explorer reads](lib/database-read.js)
- [Current genesis-window and snapshot implementation](../../../rust/saito-core/src/core/consensus/blockchain.rs)
- [Transaction and ATR implementation](../../../rust/saito-core/src/core/consensus/transaction.rs)
- [Core NFT tuple rules](../../../rust/saito-core/src/core/consensus/nft.rs)
- [NFT application model](../../../README/coding/SAITO-APPLICATIONS-NFTS-AND-SCRIPTING.md)
- [Script-address and witness model](../../../README/coding/SAITO-APPLICATIONS-PAY-TO-SCRIPT-HASH.md)
- [Consensus specification, especially ATR and fork handling](../../../README/consensus/SAITO-CONSENSUS-MECHANISM-DESCRIPTION.md)
- [Local PostgreSQL adapter work](../../lib/saito/core/database/postgres.js)
- [Three.js picking documentation](https://threejs.org/manual/pages/picking.html)
  describes selectable scene objects; graph layout and semantics remain Scan's
  responsibility.

Blockchair is the user-supplied visual reference. Its live transaction interface
was not available for inspection during this specification; this document defines
the intended interaction directly rather than claiming an exact reproduction.
