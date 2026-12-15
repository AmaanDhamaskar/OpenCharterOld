# Pool financing with priced allocations

The internal `financeWithPool` calculator combines a confirmed
[ownership snapshot](scenario-ownership.md), a timed
[pool increase](pool-top-up.md) and a [priced round](priced-round.md).
Supply one currency code and use its units for every decimal amount. The
caller confirms the currency and the opening balances. The caller also
confirms the outstanding granted share equivalents in the pool class.
They already belong to the opening holder and class rows. Reserve is the
sum of these grants and the available pool bucket.

A fixed increase adds an explicit count of available shares. A percentage
target uses a decimal fraction of the final fully diluted total. For
pre-money timing, both calculations include the increase in pricing
capitalization. For post-money timing, the opening total determines the
price. A pre-money valuation can be used directly. A post-money valuation
is normalized by subtracting the base cash target exactly. For percentage
targets the normalized amount must fit the existing decimal limits.

Pass a new cash share class, buyers' checks and any named remainder buyer.
Pro rata participation uses each named holder's confirmed opening shares
divided by the opening fully diluted total, including the starting available
reserve. Included participation is supported in both scenarios. Extra
participation is supported with a fixed increase, where the additional
shares and proceeds are part of the reconciled closing result. The available
reserve ID is reserved for the pool.

For a target, the pool solver finds the smallest increase using one aggregate
whole-share budget. The priced round independently floors each buyer's
allocation. The target requires the same exact price and whole issuance as
the solver. When buyers leave any assumed whole shares unplaced, the
calculation raises an error. An explicit remainder buyer can fill the gap.
Fractional cash residuals are valid when all assumed whole shares are placed.
With a fixed increase, all unplaced shares stay outside closing ownership
and all unspent cash remains visible in the financing result.

The result reports the assumptions, exact price, allocations and cash
residuals, granted and available reserve, the reconciled stage and exact
opening and closing ownership. The standard priced-round limits on buyers,
quantities and decimals and the ownership limits on rows and shares apply.
SAFE and note composition belongs to T40.

The calculator performs no I/O and has no ledger write path. It adds an
internal TypeScript module under AGPL-3.0-or-later with no configuration,
public exports or new dependencies.
