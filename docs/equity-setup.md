# Set up an Equity ledger

Open `/equity/setup` as a company administrator or a member with Equity access.
On an empty ledger, propose the issuer first. Enter the legal name, formation
date, two-letter country code and any known authorization. An optional formation
subdivision code uses one to three uppercase letters or digits. After an
administrator posts the issuer, reload setup. Stock plans, 409A valuations
and class authorization changes use posted classes from the same company. Each
option shows its posted OCF identifier so you can distinguish classes with the same
name. Spaces and Unicode characters in identifiers appear percent-encoded in
the picker. The exact record preview retains the original identifier.

Enter share amounts, prices and ratios as decimal strings. An initial
authorization can also use `UNLIMITED` or `NOT APPLICABLE`. A dated authorization
sets the replacement amount. It carries its own date and optional approval
dates. A plan's initial reserve uses whole shares.

## Use a directory profile

With Record access, choose a person or organization as the stakeholder's name
source. Load the company's directory profiles and select the existing entry.
Use **More profiles** to browse additional entries. Check that the display name
is the legal name you want on the proposal. If it needs a correction, update the
profile through the authorized Record workflow, then reload setup. A directory
rename or removal requires a fresh preview.

Setup reads the selected profile and copies only its name into the proposed OCF
object. It assigns the stakeholder its own OCF ID. The directory entry and its
history stay intact, and the OCF object records the name at the time of review.
The picker and preview use authenticated POST actions, with profile versions,
names, object data and submission identity kept out of the page URL.

## Enter vesting terms

Choose restricted stock for OCF v1 start and relative installment conditions.
Choose an allocation rule and an interval in days or months. An optional cliff
installment combines the installments through that number on the cliff date.
For an OCF v2 option template, enter a recurring schedule. A cliff has a length,
unit and exact fraction, such as `0.25` for 25 percent. The option label is stored
as an OCF comment. Both schedules allocate the full grant. Custom milestones,
absolute dates and multistage schedules require separately validated OCF input.

## Confirm and submit

Preview the exact OCF object and prior ledger revision. Editing requires a new
preview. **Submit for review** creates a request for a separate administrator
decision at `/equity/review`. Setup submissions have no attached evidence.
The posting review displays any missing-evidence findings. If a submission is
unconfirmed, choose **Retry same submission** from the open confirmation to
resend the exact preview with the original submission ID.

Before sending the proposal, setup saves the submission ID in this tab for
the signed-in user and company. Returning to setup in the same tab after
navigation or reload shows that ID in place of a new form. The browser
stores only the submission ID under a scoped key. Choose **Check submission
status** to look up the original request with your current Equity access and
the grant used to submit it. A verified receipt shows the request ID, prior
revision and recorded state, even after an administrator decides the request
or another posting advances the ledger. Choose **Continue to setup** to clear
the reference after seeing the receipt.

If the status is unconfirmed, the reference stays in this tab and setup keeps
the new proposal form closed. You can check again. The status check only
reads the [historical proposal receipt](equity-submission.md#recover-a-historical-submission).
For a draft that has not been sent, reload and prepare a fresh preview if the
ledger, access or selected profile changed.

Setup reuses the [native builders](equity-setup-builders.md), [proposal
submission](equity-submission.md) and [administrator review](equity-posting-review.md).
It adds no configuration, database changes, package exports or dependencies.
The existing Next.js 16.4.6, React 19.3.1, Zod 4.6.7 and Node.js 24 are MIT
licensed. The browser tests use Playwright 1.65.1 (Apache-2.0). The pinned
OCF v1.2.1 schemas use their existing Schema and Documentation License.
Application code remains AGPL-3.0-or-later.
