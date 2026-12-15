const issuer = {
  object_type: "ISSUER",
  id: "fictional-dashboard-issuer",
  legal_name: "Fictional Dashboard Company",
  formation_date: "2020-01-01",
  country_of_formation: "US",
};

const common = {
  object_type: "STOCK_CLASS",
  id: "fictional-dashboard-common",
  name: "Fictional class",
  class_type: "COMMON",
  default_id_prefix: "C-",
  initial_shares_authorized: "100.000",
  board_approval_date: "2020-01-01",
  votes_per_share: "1",
  seniority: "1",
};

const preferred = {
  ...common,
  id: "fictional-dashboard-preferred",
  class_type: "PREFERRED",
  default_id_prefix: "P-",
  initial_shares_authorized: "200.000",
  seniority: "2",
};

const holderA = {
  object_type: "STAKEHOLDER",
  id: "fictional-dashboard-holder-a",
  name: { legal_name: "Fictional investor" },
  stakeholder_type: "INSTITUTION",
};

const holderB = { ...holderA, id: "fictional-dashboard-holder-b" };

const issuanceA = {
  object_type: "TX_STOCK_ISSUANCE",
  id: "fictional-dashboard-issuance-a",
  date: "2020-01-02",
  security_id: "fictional-dashboard-certificate-a",
  custom_id: "C-1",
  stakeholder_id: holderA.id,
  stock_class_id: common.id,
  share_price: { amount: "1.2500", currency: "USD" },
  quantity: "60.000",
  stock_legend_ids: [],
  security_law_exemptions: [],
};

const issuanceB = {
  ...issuanceA,
  id: "fictional-dashboard-issuance-b",
  date: "2020-01-03",
  security_id: "fictional-dashboard-certificate-b",
  custom_id: "C-2",
  stakeholder_id: holderB.id,
  quantity: "20.000",
};

const financing = {
  object_type: "FINANCING",
  id: "fictional-dashboard-financing",
  name: "Fictional seed financing",
  issuance_ids: [issuanceA.id, issuanceB.id],
  date: issuanceB.date,
};

export const dashboardFixture = {
  objects: [
    issuer,
    common,
    preferred,
    holderA,
    holderB,
    issuanceA,
    issuanceB,
    financing,
  ],
  holderA,
  holderB,
  issuanceA,
  issuanceB,
  financing,
};
