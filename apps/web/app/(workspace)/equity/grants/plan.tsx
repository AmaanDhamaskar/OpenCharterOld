import "server-only";

import { Identity } from "../../../../components/equity/cap-table/table";
import type {
  GrantEvidence,
  GrantReview,
} from "../../../../lib/equity/grants";
import { Shares, Sources } from "./sources";

type Plan = Extract<GrantReview["plans"], { ok: true }>["value"][number];

const changeNames = {
  amendment: "Reserve amendment",
  award: "Award charge",
  stock: "Stock charge",
  return: "Return to pool",
  split: "Split adjustment",
};

export function PlanBalance({
  plan,
  evidence,
}: {
  plan: Plan;
  evidence: GrantEvidence;
}) {
  const name =
    typeof plan.plan.plan_name === "string"
      ? plan.plan.plan_name
      : "Unnamed plan";
  return (
    <div className="grid min-w-0 gap-3">
      <h3 className="text-lg font-semibold">
        <Identity label={{ name, id: plan.plan.id }} />
      </h3>
      <dl className="grid gap-2 sm:grid-cols-3">
        <Shares label="Initial reserve" value={plan.initialAuthorized} />
        <Shares label="Authorized reserve" value={plan.authorized} />
        <Shares label="Gross charges" value={plan.charged} />
        <Shares label="Returned to pool" value={plan.returned} />
        <Shares label="Net commitments" value={plan.committed} />
        <Shares label="Available balance" value={plan.available} />
      </dl>
      <Sources id={plan.authorizationSourceId} evidence={evidence} />
      {plan.history.length > 0 && (
        <details>
          <summary className="w-fit cursor-pointer font-semibold">
            Pool history
          </summary>
          <ol className="mt-2 grid gap-3">
            {plan.history.map((day) => (
              <li key={day.date} className="grid gap-1">
                <p>
                  <time dateTime={day.date}>{day.date}</time> · Closing
                  balance{" "}
                  <bdi className="tabular-nums">{day.available}</bdi>
                </p>
                <ul className="grid gap-2 border-s border-outline-subtle ps-3">
                  {day.changes.map((change) => (
                    <li key={change.source.id}>
                      <p>
                        {changeNames[change.kind]}{" "}
                        <bdi className="tabular-nums">
                          {change.kind === "split"
                            ? change.ratio
                            : change.quantity}
                        </bdi>
                      </p>
                      <Sources id={change.source.id} evidence={evidence} />
                      {change.kind === "return" && (
                        <Sources id={change.disposal.id} evidence={evidence} />
                      )}
                      {change.kind === "split" &&
                        change.splitSourceIds
                          .filter((id) => id !== change.source.id)
                          .map((id) => (
                            <Sources key={id} id={id} evidence={evidence} />
                          ))}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        </details>
      )}
    </div>
  );
}
