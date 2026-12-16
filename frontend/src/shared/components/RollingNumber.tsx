/**
 * RollingNumber — mechanical odometer digits.
 *
 * Non-digit characters (currency signs, separators, %, +, -, commas) render
 * statically; every digit becomes a vertical 0-9 column that slides smoothly to
 * its target value whenever the number changes.
 */
export function RollingNumber({ value, className = "" }: { value: string; className?: string }) {
  return (
    <span className={`rolling-number ${className}`} aria-label={value}>
      {Array.from(value).map((ch, index) => {
        if (ch < "0" || ch > "9") {
          return (
            <span key={`${index}-${ch}`} className="inline-block whitespace-pre">
              {ch}
            </span>
          );
        }
        return <RollingDigit key={`${index}-${ch}`} digit={Number(ch)} />;
      })}
    </span>
  );
}

function RollingDigit({ digit }: { digit: number }) {
  return (
    <span className="rolling-digit" aria-hidden="true">
      <span className="rolling-digit-col" style={{ transform: `translateY(-${digit * 10}%)` }}>
        {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
          <span key={n} className="rolling-digit-cell">
            {n}
          </span>
        ))}
      </span>
    </span>
  );
}
