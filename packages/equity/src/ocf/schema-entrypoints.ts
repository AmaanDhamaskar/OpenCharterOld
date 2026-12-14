export const objectSchemaPaths = {
  CE_STAKEHOLDER_RELATIONSHIP:
    "objects/transactions/change_event/StakeholderRelationshipChangeEvent.schema.json",
  CE_STAKEHOLDER_STATUS:
    "objects/transactions/change_event/StakeholderStatusChangeEvent.schema.json",
  DOCUMENT: "objects/Document.schema.json",
  FINANCING: "objects/Financing.schema.json",
  ISSUER: "objects/Issuer.schema.json",
  STAKEHOLDER: "objects/Stakeholder.schema.json",
  STOCK_CLASS: "objects/StockClass.schema.json",
  STOCK_LEGEND_TEMPLATE: "objects/StockLegendTemplate.schema.json",
  STOCK_PLAN: "objects/StockPlan.schema.json",
  TX_CONVERTIBLE_ACCEPTANCE:
    "objects/transactions/acceptance/ConvertibleAcceptance.schema.json",
  TX_CONVERTIBLE_CANCELLATION:
    "objects/transactions/cancellation/ConvertibleCancellation.schema.json",
  TX_CONVERTIBLE_CONVERSION:
    "objects/transactions/conversion/ConvertibleConversion.schema.json",
  TX_CONVERTIBLE_ISSUANCE:
    "objects/transactions/issuance/ConvertibleIssuance.schema.json",
  TX_CONVERTIBLE_RETRACTION:
    "objects/transactions/retraction/ConvertibleRetraction.schema.json",
  TX_CONVERTIBLE_TRANSFER:
    "objects/transactions/transfer/ConvertibleTransfer.schema.json",
  TX_EQUITY_COMPENSATION_ACCEPTANCE:
    "objects/transactions/acceptance/EquityCompensationAcceptance.schema.json",
  TX_EQUITY_COMPENSATION_CANCELLATION:
    "objects/transactions/cancellation/EquityCompensationCancellation.schema.json",
  TX_EQUITY_COMPENSATION_EXERCISE:
    "objects/transactions/exercise/EquityCompensationExercise.schema.json",
  TX_EQUITY_COMPENSATION_ISSUANCE:
    "objects/transactions/issuance/EquityCompensationIssuance.schema.json",
  TX_EQUITY_COMPENSATION_RELEASE:
    "objects/transactions/release/EquityCompensationRelease.schema.json",
  TX_EQUITY_COMPENSATION_REPRICING:
    "objects/transactions/repricing/EquityCompensationRepricing.schema.json",
  TX_EQUITY_COMPENSATION_RETRACTION:
    "objects/transactions/retraction/EquityCompensationRetraction.schema.json",
  TX_EQUITY_COMPENSATION_TRANSFER:
    "objects/transactions/transfer/EquityCompensationTransfer.schema.json",
  TX_ISSUER_AUTHORIZED_SHARES_ADJUSTMENT:
    "objects/transactions/adjustment/IssuerAuthorizedSharesAdjustment.schema.json",
  TX_PLAN_SECURITY_ACCEPTANCE:
    "objects/transactions/acceptance/PlanSecurityAcceptance.schema.json",
  TX_PLAN_SECURITY_CANCELLATION:
    "objects/transactions/cancellation/PlanSecurityCancellation.schema.json",
  TX_PLAN_SECURITY_EXERCISE:
    "objects/transactions/exercise/PlanSecurityExercise.schema.json",
  TX_PLAN_SECURITY_ISSUANCE:
    "objects/transactions/issuance/PlanSecurityIssuance.schema.json",
  TX_PLAN_SECURITY_RELEASE:
    "objects/transactions/release/PlanSecurityRelease.schema.json",
  TX_PLAN_SECURITY_RETRACTION:
    "objects/transactions/retraction/PlanSecurityRetraction.schema.json",
  TX_PLAN_SECURITY_TRANSFER:
    "objects/transactions/transfer/PlanSecurityTransfer.schema.json",
  TX_STOCK_ACCEPTANCE:
    "objects/transactions/acceptance/StockAcceptance.schema.json",
  TX_STOCK_CANCELLATION:
    "objects/transactions/cancellation/StockCancellation.schema.json",
  TX_STOCK_CLASS_AUTHORIZED_SHARES_ADJUSTMENT:
    "objects/transactions/adjustment/StockClassAuthorizedSharesAdjustment.schema.json",
  TX_STOCK_CLASS_CONVERSION_RATIO_ADJUSTMENT:
    "objects/transactions/adjustment/StockClassConversionRatioAdjustment.schema.json",
  TX_STOCK_CLASS_SPLIT:
    "objects/transactions/split/StockClassSplit.schema.json",
  TX_STOCK_CONSOLIDATION:
    "objects/transactions/consolidation/StockConsolidation.schema.json",
  TX_STOCK_CONVERSION:
    "objects/transactions/conversion/StockConversion.schema.json",
  TX_STOCK_ISSUANCE: "objects/transactions/issuance/StockIssuance.schema.json",
  TX_STOCK_PLAN_POOL_ADJUSTMENT:
    "objects/transactions/adjustment/StockPlanPoolAdjustment.schema.json",
  TX_STOCK_PLAN_RETURN_TO_POOL:
    "objects/transactions/return_to_pool/StockPlanReturnToPool.schema.json",
  TX_STOCK_REISSUANCE:
    "objects/transactions/reissuance/StockReissuance.schema.json",
  TX_STOCK_REPURCHASE:
    "objects/transactions/repurchase/StockRepurchase.schema.json",
  TX_STOCK_RETRACTION:
    "objects/transactions/retraction/StockRetraction.schema.json",
  TX_STOCK_TRANSFER: "objects/transactions/transfer/StockTransfer.schema.json",
  TX_VESTING_ACCELERATION:
    "objects/transactions/vesting/VestingAcceleration.schema.json",
  TX_VESTING_EVENT: "objects/transactions/vesting/VestingEvent.schema.json",
  TX_VESTING_START: "objects/transactions/vesting/VestingStart.schema.json",
  TX_WARRANT_ACCEPTANCE:
    "objects/transactions/acceptance/WarrantAcceptance.schema.json",
  TX_WARRANT_CANCELLATION:
    "objects/transactions/cancellation/WarrantCancellation.schema.json",
  TX_WARRANT_EXERCISE:
    "objects/transactions/exercise/WarrantExercise.schema.json",
  TX_WARRANT_ISSUANCE:
    "objects/transactions/issuance/WarrantIssuance.schema.json",
  TX_WARRANT_RETRACTION:
    "objects/transactions/retraction/WarrantRetraction.schema.json",
  TX_WARRANT_TRANSFER:
    "objects/transactions/transfer/WarrantTransfer.schema.json",
  VALUATION: "objects/Valuation.schema.json",
  VESTING_TERMS: "objects/VestingTerms.schema.json",
} as const;

export const fileSchemaPaths = {
  OCF_DOCUMENTS_FILE: "files/DocumentsFile.schema.json",
  OCF_FINANCINGS_FILE: "files/FinancingsFile.schema.json",
  OCF_MANIFEST_FILE: "files/OCFManifestFile.schema.json",
  OCF_STAKEHOLDERS_FILE: "files/StakeholdersFile.schema.json",
  OCF_STOCK_CLASSES_FILE: "files/StockClassesFile.schema.json",
  OCF_STOCK_LEGEND_TEMPLATES_FILE: "files/StockLegendTemplatesFile.schema.json",
  OCF_STOCK_PLANS_FILE: "files/StockPlansFile.schema.json",
  OCF_TRANSACTIONS_FILE: "files/TransactionsFile.schema.json",
  OCF_VALUATIONS_FILE: "files/ValuationsFile.schema.json",
  OCF_VESTING_TERMS_FILE: "files/VestingTermsFile.schema.json",
} as const;
