import { dashboardFixture } from "./equity-dashboard-fixture";

const [issuer, common] = dashboardFixture.objects;
const { holderA, issuanceA } = dashboardFixture;
const holderB = {
  ...dashboardFixture.holderB,
  name: { legal_name: "Fictional grant recipient" },
};

const plan = {
  id: "fictional-grants-plan",
  object_type: "STOCK_PLAN",
  plan_name: "Fictional Incentive Plan",
  initial_shares_reserved: "80",
  stock_class_ids: [common.id],
  board_approval_date: "2024-06-01",
};
const terms = {
  id: "fictional-grants-terms",
  object_type: "VESTING_TERMS",
  name: "One-year cliff",
  description: "Fictional grant vesting at the first anniversary.",
  allocation_type: "CUMULATIVE_ROUND_DOWN",
  vesting_conditions: [
    {
      id: "fictional-grants-start",
      trigger: { type: "VESTING_START_DATE" },
      next_condition_ids: ["fictional-grants-cliff"],
      portion: { numerator: "0", denominator: "1" },
    },
    {
      id: "fictional-grants-cliff",
      trigger: {
        type: "VESTING_SCHEDULE_RELATIVE",
        relative_to_condition_id: "fictional-grants-start",
        period: {
          type: "MONTHS",
          length: 6,
          occurrences: 2,
          day_of_month: "01",
          cliff_installment: 2,
        },
      },
      next_condition_ids: [],
      portion: { numerator: "1", denominator: "1" },
    },
  ],
};
const grant = {
  id: "fictional-grants-option",
  object_type: "TX_EQUITY_COMPENSATION_ISSUANCE",
  date: "2024-06-01",
  security_id: "fictional-grants-option-security",
  stakeholder_id: holderA.id,
  stock_plan_id: plan.id,
  stock_class_id: common.id,
  custom_id: "O-001",
  compensation_type: "OPTION_NSO",
  quantity: "40",
  exercise_price: { amount: "0.125", currency: "USD" },
  early_exercisable: false,
  expiration_date: "2034-06-01",
  security_law_exemptions: [],
  termination_exercise_windows: [],
  vesting_terms_id: terms.id,
};
const start = {
  id: "fictional-grants-vesting-start",
  object_type: "TX_VESTING_START",
  date: grant.date,
  security_id: grant.security_id,
  vesting_condition_id: "fictional-grants-start",
};
const cancelled = {
  ...grant,
  id: "fictional-grants-cancelled",
  security_id: "fictional-grants-cancelled-security",
  stakeholder_id: holderB.id,
  custom_id: "O-002",
  quantity: "10",
};
const cancellation = {
  id: "fictional-grants-cancellation",
  object_type: "TX_EQUITY_COMPENSATION_CANCELLATION",
  date: "2024-10-01",
  security_id: cancelled.security_id,
  quantity: "10",
  reason_text: "Fictional award cancellation",
};
const returned = {
  id: "fictional-grants-return",
  object_type: "TX_STOCK_PLAN_RETURN_TO_POOL",
  date: "2024-10-02",
  stock_plan_id: plan.id,
  security_id: cancelled.security_id,
  quantity: "10",
  reason_text: "Fictional return to pool",
};
const stock = {
  ...issuanceA,
  id: "fictional-grants-stock",
  date: "2024-06-01",
  security_id: "fictional-grants-stock-security",
  issuance_type: "RSA",
  stock_plan_id: plan.id,
  quantity: "5",
  vestings: [
    { date: "2025-06-01", amount: "2" },
    { date: "2025-08-01", amount: "3" },
  ],
};
const adjustment = {
  id: "fictional-grants-adjustment",
  object_type: "TX_STOCK_PLAN_POOL_ADJUSTMENT",
  date: "2024-12-01",
  shares_reserved: "100",
  stock_plan_id: plan.id,
};
const acceleration = {
  id: "fictional-grants-acceleration",
  object_type: "TX_VESTING_ACCELERATION",
  date: "2024-12-01",
  quantity: "10",
  security_id: grant.security_id,
  reason_text: "Fictional acceleration",
};

const fixedDate = "2025-07-01";
const transferDate = "2025-06-15";
const fixedTerms = {
  ...terms,
  id: "fictional-grants-fixed-terms",
  name: "Fixed-date vesting",
  description: "Fictional award with two fixed dates.",
  vesting_conditions: [
    {
      id: "fictional-grants-fixed-first",
      trigger: { type: "VESTING_SCHEDULE_ABSOLUTE", date: fixedDate },
      next_condition_ids: [],
      portion: { numerator: "1", denominator: "4" },
    },
    {
      id: "fictional-grants-fixed-second",
      trigger: { type: "VESTING_SCHEDULE_ABSOLUTE", date: "2025-08-01" },
      next_condition_ids: [],
      portion: { numerator: "3", denominator: "4" },
    },
  ],
};
const fixedStock = {
  ...issuanceA,
  id: "fictional-grants-fixed-stock",
  security_id: "fictional-grants-fixed-stock-security",
  date: "2025-06-20",
  custom_id: "C-5",
  issuance_type: "RSA",
  stock_plan_id: plan.id,
  quantity: "4",
  vesting_terms_id: fixedTerms.id,
};
const fixedGrant = {
  ...grant,
  id: "fictional-grants-fixed-option",
  security_id: "fictional-grants-fixed-option-security",
  date: "2025-06-02",
  custom_id: "O-003",
  quantity: "12",
  expiration_date: "2025-07-15",
  vesting_terms_id: fixedTerms.id,
};
const awardSuccessor = {
  ...fixedGrant,
  id: "fictional-grants-option-successor",
  security_id: "fictional-grants-option-successor-security",
  date: transferDate,
  stakeholder_id: holderB.id,
  custom_id: "O-004",
};
const awardTransfer = {
  id: "fictional-grants-award-transfer",
  object_type: "TX_EQUITY_COMPENSATION_TRANSFER",
  date: transferDate,
  security_id: fixedGrant.security_id,
  quantity: fixedGrant.quantity,
  resulting_security_ids: [awardSuccessor.security_id],
};
const stockSuccessor = {
  ...issuanceA,
  id: "fictional-grants-stock-successor",
  security_id: "fictional-grants-stock-successor-security",
  date: transferDate,
  stakeholder_id: holderB.id,
  custom_id: "C-3",
  issuance_type: "RSA",
  stock_plan_id: plan.id,
  quantity: stock.quantity,
};
const stockTransfer = {
  id: "fictional-grants-stock-transfer",
  object_type: "TX_STOCK_TRANSFER",
  date: transferDate,
  security_id: stock.security_id,
  quantity: stock.quantity,
  resulting_security_ids: [stockSuccessor.security_id],
};

const rsu = {
  id: "fictional-grants-rsu",
  object_type: "TX_EQUITY_COMPENSATION_ISSUANCE",
  date: "2025-07-02",
  security_id: "fictional-grants-rsu-security",
  stakeholder_id: holderA.id,
  stock_plan_id: plan.id,
  stock_class_id: common.id,
  custom_id: "R-001",
  compensation_type: "RSU",
  quantity: "4",
  expiration_date: null,
  security_law_exemptions: [],
  termination_exercise_windows: [],
};
const contingentTerms = {
  id: "fictional-grants-contingent-terms",
  object_type: "VESTING_TERMS",
  statements: [
    {
      order: 1,
      percentage: "1",
      schedule: { occurrences: 2, period: 1, period_type: "MONTHS" },
    },
  ],
};
const contingentGrant = {
  ...rsu,
  id: "fictional-grants-contingent",
  date: "2025-06-10",
  security_id: "fictional-grants-contingent-security",
  custom_id: "R-003",
  quantity: "8",
  vesting_template_id: contingentTerms.id,
  vesting_start_date: "9999-12-31",
};
const ordinary = {
  ...issuanceA,
  id: "fictional-grants-ordinary",
  date: "2025-06-16",
  security_id: "fictional-grants-ordinary-security",
  stakeholder_id: holderB.id,
  custom_id: "C-5",
  quantity: "3",
};
const combined = {
  ...ordinary,
  id: "fictional-grants-combined",
  date: "2025-06-17",
  security_id: "fictional-grants-combined-security",
  custom_id: "C-6",
  quantity: "8",
};
const consolidation = {
  id: "fictional-grants-consolidation",
  object_type: "TX_STOCK_CONSOLIDATION",
  date: combined.date,
  security_ids: [stockSuccessor.security_id, ordinary.security_id],
  resulting_security_id: combined.security_id,
};
const stockRecipient = {
  ...combined,
  id: "fictional-grants-stock-recipient",
  date: "2025-06-18",
  security_id: "fictional-grants-stock-recipient-security",
  stakeholder_id: holderA.id,
  custom_id: "C-7",
  quantity: "2",
};
const stockBalance = {
  ...combined,
  id: "fictional-grants-retained",
  date: stockRecipient.date,
  security_id: "fictional-grants-retained-security",
  custom_id: "C-8",
  quantity: "6",
};
const partialTransfer = {
  id: "fictional-grants-partial-stock-transfer",
  object_type: "TX_STOCK_TRANSFER",
  date: stockRecipient.date,
  security_id: combined.security_id,
  quantity: stockRecipient.quantity,
  resulting_security_ids: [stockRecipient.security_id],
  balance_security_id: stockBalance.security_id,
};
const rsuSuccessor = {
  ...rsu,
  id: "fictional-grants-rsu-successor",
  date: "2025-07-03",
  security_id: "fictional-grants-rsu-successor-security",
  stakeholder_id: holderB.id,
  custom_id: "R-002",
};
const rsuTransfer = {
  id: "fictional-grants-rsu-transfer",
  object_type: "TX_EQUITY_COMPENSATION_TRANSFER",
  date: rsuSuccessor.date,
  security_id: rsu.security_id,
  quantity: rsu.quantity,
  resulting_security_ids: [rsuSuccessor.security_id],
};
const settlement = {
  ...issuanceA,
  id: "fictional-grants-rsu-settlement",
  date: "2025-07-06",
  security_id: "fictional-grants-rsu-settlement-security",
  stakeholder_id: holderB.id,
  custom_id: "C-4",
  quantity: rsu.quantity,
};
const rsuRelease = {
  id: "fictional-grants-rsu-release",
  object_type: "TX_EQUITY_COMPENSATION_RELEASE",
  date: "2025-07-04",
  security_id: rsuSuccessor.security_id,
  quantity: rsu.quantity,
  settlement_date: settlement.date,
  release_price: issuanceA.share_price,
  resulting_security_ids: [settlement.security_id],
};

export const grantsFixture = {
  objects: [
    issuer,
    common,
    holderA,
    holderB,
    plan,
    terms,
    grant,
    start,
    cancelled,
    cancellation,
    returned,
    stock,
    adjustment,
    acceleration,
    fixedTerms,
    fixedGrant,
    awardTransfer,
    awardSuccessor,
    stockTransfer,
    stockSuccessor,
    contingentTerms,
    contingentGrant,
    ordinary,
    consolidation,
    combined,
    partialTransfer,
    stockBalance,
    stockRecipient,
    rsu,
    rsuTransfer,
    rsuSuccessor,
    rsuRelease,
    settlement,
  ],
  plan,
  holderA,
  holderB,
  fixedDate,
  transferDate,
  fixedGrant,
  fixedStock,
  awardSuccessor,
  awardTransfer,
  stockSuccessor,
  stockTransfer,
  contingentGrant,
  consolidation,
  combined,
  partialTransfer,
  stockBalance,
  stockRecipient,
  rsu,
  rsuSuccessor,
  rsuRelease,
  grant,
  stock,
  adjustment,
  acceleration,
};
