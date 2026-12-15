import { dashboardFixture } from "./equity-dashboard-fixture";

const [issuer, common] = dashboardFixture.objects;
const { holderA, holderB, issuanceA } = dashboardFixture;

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
          length: 12,
          occurrences: 1,
          day_of_month: "01",
          cliff_installment: 1,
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
  vestings: [{ date: "2025-06-01", amount: "5" }],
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
  ],
  plan,
  grant,
  stock,
  adjustment,
  acceleration,
};
