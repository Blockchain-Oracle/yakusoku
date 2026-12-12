// Text carries the complete breakdown. A proportional bar is only meaningful
// when both figures are measured in the same asset.
type Portion = { label: string; value: string; units?: bigint };
export function ReleaseSplit({ first, rest }: { first: Portion; rest: Portion }) {
  const total = first.units !== undefined && rest.units !== undefined ? first.units + rest.units : 0n;
  const share = total > 0n && first.units !== undefined ? Number((first.units * 10000n) / total) / 100 : null;
  return (
    <div className="release-split">
      {share !== null && (
        <div aria-hidden="true" className="release-meter">
          <span style={{ width: share + "%" }} />
        </div>
      )}
      <dl>
        {[first, rest].map(({ label, value }, index) => (
          <div key={index}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
