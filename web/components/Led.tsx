// Text on the board. Doto's dot-matrix period reads like a comma at small
// sizes, so decimal points are set as a plain round dot.

export function Led({
  children,
  tone = "amber",
  className = "",
}: {
  children: string | number;
  tone?: "amber" | "white" | "dim";
  className?: string;
}) {
  const parts = String(children).split(".");
  const cls = `led${tone === "amber" ? "" : ` ${tone}`}${className ? ` ${className}` : ""}`;
  return (
    <span className={cls}>
      {parts.map((p, i) => (
        <span key={i}>
          {i > 0 && <span className="dp">.</span>}
          {p}
        </span>
      ))}
    </span>
  );
}
