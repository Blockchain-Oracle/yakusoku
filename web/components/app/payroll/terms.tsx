import { money, moneyShort, usd } from "@/lib/format";
import { displayDate, schedule, type PayTerms } from "@/lib/pay-cycle";
import type { Price } from "@/lib/server/prices";

export function Rate({ price, test }: { price: Price | null; test: boolean }) {
  return (
    <small>
      {price
        ? (test ? "Test ADA valued at the mainnet price · " : "") +
          "$" +
          price.adaUsd.toFixed(4) +
          " per ADA · " +
          price.source +
          " · " +
          new Date(price.at).toISOString().slice(11, 16) +
          " UTC"
        : "USD price unavailable"}
    </small>
  );
}
export function Amount({ terms: t, value = t.amount, price }: { terms: PayTerms; value?: string; price: Price | null }) {
  return (
    <span title={money(t.token.unit, value, t.token).text} className="compensation">
      {moneyShort(t.token.unit, value, t.token).text}
      <small>{usd(t.token.unit, value, price?.adaUsd ?? null) ?? "No price yet"}</small>
    </span>
  );
}
export function Terms({ terms: t, price, test }: { terms: PayTerms; price: Price | null; test: boolean }) {
  const first = schedule(t, 1)[0];
  return (
    <div className="terms-card">
      <div className="desk-row">
        <div>
          <h2>{t.name}</h2>
          <small>{t.role}</small>
        </div>
        <Amount terms={t} price={price} />
      </div>
      <dl>
        <dt>Pay</dt>
        <dd>{t.kind === "Fixed" ? t.frequency : t.kind}</dd>
        <dt>Exact amount</dt>
        <dd>{money(t.token.unit, t.amount, t.token).text}</dd>
        <dt>Start date</dt>
        <dd>{displayDate(t.start)}</dd>
        {first && (
          <>
            <dt>First payment</dt>
            <dd>
              {money(t.token.unit, first.amount, t.token).text} · {displayDate(first.due)}
            </dd>
          </>
        )}
        <dt>End date</dt>
        <dd>{t.end ? displayDate(t.end) : "Open-ended"}</dd>
        <dt>Notice</dt>
        <dd>{t.notice} days</dd>
      </dl>
      {t.token.unit !== "lovelace" ? (
        <small className="break-all">Asset ID · {t.token.unit}</small>
      ) : (
        <Rate price={price} test={test} />
      )}
      {t.note && <p>{t.note}</p>}
    </div>
  );
}
