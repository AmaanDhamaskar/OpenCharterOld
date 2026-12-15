import { reconcileAuthorizationHistory } from "./authorization-history.ts";
import { checkGrantValuations } from "./grant-valuations.ts";
import { replayInstrumentsFromStock } from "./instrument-replay.ts";
import {
  checkAuthorizations,
  checkPools,
  checkSourceIds,
  exactShareText,
} from "./ledger-check-capacity.ts";
import { compareText } from "./ocf/replay-order.ts";
import { textField } from "./ocf/relationship-types.ts";
import { replayPlans } from "./plan-replay.ts";
import type {
  ApprovedEquityProposal,
  PendingEquityProposal,
} from "./review-proposal.ts";
import { replayStock } from "./stock-replay.ts";
import { reconcileStockVesting } from "./stock-vesting.ts";
import { reconcileTransactionEvidence } from "./transaction-evidence.ts";

export type LedgerChecksSnapshot = Parameters<
  typeof reconcileTransactionEvidence
>[0];
type Proposal = PendingEquityProposal | ApprovedEquityProposal;
type Stock = Extract<ReturnType<typeof replayStock>, { ok: true }>["value"];
type Evidence = Extract<
  ReturnType<typeof reconcileTransactionEvidence>,
  { ok: true }
>["value"];
type StockVesting = Extract<
  ReturnType<typeof reconcileStockVesting>,
  { ok: true }
>["value"];

function valuationFindings(snapshot: Stock["history"]["snapshot"]) {
  return checkGrantValuations(snapshot).flatMap((calculation) => {
    if (calculation.status === "current") return [];
    return [
      Object.freeze({
        code: "grant_409a_review",
        severity: calculation.status === "unconfirmed" ? "review" : "warning",
        date: calculation.grantDate,
        subjectId: calculation.grantId,
        sourceIds: checkSourceIds(
          calculation.grantId,
          calculation.stockClassId,
          calculation.classSourceId,
          calculation.stockPlanId,
          calculation.evidence?.valuationId,
        ),
        calculation,
        nextStep:
          "Ask counsel to verify the grant class and the dated 409A evidence available on the grant date.",
      } as const),
    ];
  });
}

function evidenceFindings(
  snapshot: Stock["history"]["snapshot"],
  evidence: Evidence,
  pending: { readonly requestId?: string } | undefined,
) {
  return evidence.flatMap((item) => {
    const transaction = snapshot.objectById(item.transaction_id);
    if (!transaction) return [];
    const base = {
      date: textField(transaction, "date")!,
      subjectId: transaction.id,
      sourceIds: checkSourceIds(transaction.id),
      severity: "review",
    } as const;
    const calculation = Object.freeze({
      transactionRowId: item.transaction_row_id,
      status: item.transaction_row_id === null ? "proposed" : "posted",
    } as const);
    const findings = [];
    if (item.instrument === null)
      findings.push(
        Object.freeze({
          ...base,
          code: "instrument_evidence_missing",
          calculation,
          nextStep: "Locate and verify the exact instrument version.",
        } as const),
      );
    if (item.consent === null)
      findings.push(
        Object.freeze({
          ...base,
          code: "corporate_consent_missing",
          calculation,
          nextStep: "Ask counsel to verify and link the consent record.",
        } as const),
      );
    if (item.transaction_row_id === null && pending)
      findings.push(
        Object.freeze({
          ...base,
          code: "posting_approval_missing",
          sourceIds: checkSourceIds(transaction.id, pending.requestId),
          calculation: Object.freeze({
            ...calculation,
            ...pending,
          }),
          nextStep:
            "Route the exact posting proposal to a current administrator for a decision.",
        } as const),
      );
    return findings;
  });
}

function restrictionFindings(stockVesting: StockVesting) {
  return stockVesting.originals.map(
    ({ issuance, origin, issuedQuantity, atTrigger, schedule }) =>
      Object.freeze({
        code: "restricted_stock_83b_review",
        severity: "info",
        date: origin.trigger.date,
        subjectId: issuance.id,
        sourceIds: checkSourceIds(
          issuance.id,
          origin.trigger.id,
          schedule?.issuanceId,
          schedule?.termsId ?? textField(issuance, "vesting_terms_id"),
          atTrigger.kind === "unresolved" ? atTrigger.sourceId : undefined,
        ),
        calculation: Object.freeze({
          origin: origin.kind,
          triggerId: origin.trigger.id,
          securityId: issuance.security_id,
          issuedShares: exactShareText(issuedQuantity),
          atTrigger:
            atTrigger.kind === "resolved"
              ? Object.freeze({
                  kind: "resolved",
                  vestedShares: exactShareText(atTrigger.vestedQuantity),
                  unvestedShares: exactShareText(atTrigger.unvestedQuantity),
                } as const)
              : atTrigger,
        }),
        nextStep:
          "Ask counsel or a tax adviser to review potential 83(b) relevance for this issuance.",
      } as const),
  );
}

type Diagnostic = Readonly<{
  check: "instruments" | "plans" | "stock_vesting";
  code: string;
  message: string;
  sourceId?: string;
}>;

function diagnostic(
  check: Diagnostic["check"],
  failure: Omit<Diagnostic, "check">,
): Diagnostic {
  const { code, message, sourceId } = failure;
  return Object.freeze({ check, code, message, sourceId });
}

export type LedgerCheckFinding =
  | ReturnType<typeof checkAuthorizations>["findings"][number]
  | ReturnType<typeof checkPools>["findings"][number]
  | ReturnType<typeof valuationFindings>[number]
  | ReturnType<typeof evidenceFindings>[number]
  | ReturnType<typeof restrictionFindings>[number];

function compareFindings(left: LedgerCheckFinding, right: LedgerCheckFinding) {
  return (
    compareText(left.date, right.date) ||
    compareText(left.subjectId, right.subjectId) ||
    compareText(left.code, right.code)
  );
}

/** Review an authorized ledger and optional verified proposal through a civil date. */
export function checkLedger(
  snapshot: LedgerChecksSnapshot,
  asOf: string,
  proposal?: Proposal,
) {
  const evidence = reconcileTransactionEvidence(snapshot, proposal);
  if (!evidence.ok) return evidence;

  const records = snapshot.objects.map(({ payload }) => payload);
  if (proposal) records.push(...proposal.objects);
  const checked = replayStock(records, asOf);
  if (!checked.ok) return checked;
  const stock = checked.value;
  const pending =
    proposal && !("approval" in proposal)
      ? { requestId: proposal.request_id }
      : undefined;
  return {
    ok: true,
    value: checkLedgerFromReplay(
      stock,
      evidence.value,
      pending,
      replayLedgerReview(stock),
    ),
  } as const;
}

export function replayLedgerReview(stock: Stock) {
  const instruments = replayInstrumentsFromStock(stock);
  if (!instruments.ok) return { ok: false, instruments } as const;
  return {
    ok: true,
    instruments,
    plans: replayPlans(instruments.value),
    vesting: reconcileStockVesting(instruments.value),
  } as const;
}

export function checkLedgerFromReplay(
  stock: Stock,
  evidence: Evidence,
  pending: { readonly requestId?: string } | undefined,
  replay: ReturnType<typeof replayLedgerReview>,
) {
  const dated = stock.history.snapshot;
  const { asOf } = dated;
  const history = reconcileAuthorizationHistory(stock);
  const authorization = checkAuthorizations(history);
  const findings: LedgerCheckFinding[] = [
    ...authorization.findings,
    ...valuationFindings(dated),
    ...evidenceFindings(dated, evidence, pending),
  ];
  const historical: (
    | ReturnType<typeof checkAuthorizations>["historical"][number]
    | ReturnType<typeof checkPools>["historical"][number]
  )[] = [...authorization.historical];
  const diagnostics: Diagnostic[] = [];

  if (!replay.ok) {
    diagnostics.push(diagnostic("instruments", replay.instruments));
  } else {
    const { plans, vesting } = replay;
    if (plans.ok) {
      const pools = checkPools(plans.value, asOf);
      findings.push(...pools.findings);
      historical.push(...pools.historical);
    } else {
      diagnostics.push(diagnostic("plans", plans));
    }

    if (vesting.ok) findings.push(...restrictionFindings(vesting.value));
    else diagnostics.push(diagnostic("stock_vesting", vesting));
  }

  return Object.freeze({
    asOf,
    findings: Object.freeze(findings.sort(compareFindings)),
    historicalFindings: Object.freeze(
      historical.sort((left, right) =>
        compareFindings(left.finding, right.finding),
      ),
    ),
    diagnostics: Object.freeze(diagnostics),
  });
}

export type LedgerChecksResult = ReturnType<typeof checkLedger>;
