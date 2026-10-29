"use client";

// Text box that only reports its value on Enter or when it loses focus,
// so totals don't jump on every key press.
export function CommitInput({
  value,
  onCommit,
  className,
  placeholder,
  label,
}: {
  value: string | number;
  onCommit: (v: string) => void;
  className?: string;
  placeholder?: string;
  label?: string;
}) {
  return (
    <input
      key={String(value)} // new value from outside resets the box
      defaultValue={value}
      className={className}
      placeholder={placeholder}
      aria-label={label}
      inputMode="decimal"
      onBlur={(e) => {
        const v = e.target.value.trim();
        if (v === String(value)) return;
        onCommit(v);
        e.target.value = String(value); // a bad entry snaps back; a good one re-renders
      }}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
    />
  );
}
