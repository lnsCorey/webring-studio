import React, { useId } from 'react';

interface FieldProps {
  label: React.ReactNode;
  hint?: React.ReactNode;
  error?: React.ReactNode;
  className?: string;
  labelClassName?: string;
  children: (props: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: true }) => React.ReactNode;
}

/**
 * Accessible form field wrapper: generates a stable id with useId(), links <label htmlFor>,
 * and wires aria-describedby for optional hint/error text.
 */
export function Field({
  label,
  hint,
  error,
  className = '',
  labelClassName = 'block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1.5',
  children,
}: FieldProps) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errId = error ? `${id}-error` : undefined;
  const describedBy = [errId, hintId].filter(Boolean).join(' ') || undefined;

  return (
    <div className={className}>
      <label htmlFor={id} className={labelClassName}>
        {label}
      </label>
      {children({
        id,
        'aria-describedby': describedBy,
        ...(error ? { 'aria-invalid': true } : {}),
      })}
      {error && (
        <p id={errId} role="alert" className="text-xs text-rose-300 mt-1">
          {error}
        </p>
      )}
      {hint && (
        <p id={hintId} className="text-xs text-slate-400 mt-1">
          {hint}
        </p>
      )}
    </div>
  );
}
