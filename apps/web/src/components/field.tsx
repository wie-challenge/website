'use client';
import { useState } from 'react';
import { useT } from '@/i18n/client';
import { Input } from './ui/input';
import { Label } from './ui/label';
export function Field({
  name,
  label,
  type = 'text',
  autoComplete,
  error,
  hint,
  defaultValue,
}: {
  name: string;
  label: string;
  type?: string;
  autoComplete?: string;
  error?: string[];
  hint?: string;
  defaultValue?: string;
}) {
  const t = useT();
  const [visible, setVisible] = useState(false);
  const password = type === 'password';
  return (
    <div className="field">
      <Label htmlFor={name}>{label}</Label>
      <div className="input-wrap">
        <Input
          id={name}
          name={name}
          type={password && visible ? 'text' : type}
          autoComplete={autoComplete}
          defaultValue={defaultValue}
          required
          aria-invalid={Boolean(error?.length)}
          aria-describedby={
            [hint ? `${name}-hint` : '', error?.length ? `${name}-error` : '']
              .filter(Boolean)
              .join(' ') || undefined
          }
        />
        {password && (
          <button
            type="button"
            className="reveal"
            aria-label={
              visible
                ? t('Hide {label}', { label: label.toLowerCase() })
                : t('Show {label}', { label: label.toLowerCase() })
            }
            onClick={() => setVisible((value) => !value)}
          >
            {visible ? t('Hide') : t('Show')}
          </button>
        )}
      </div>
      {hint && (
        <span className="hint" id={`${name}-hint`}>
          {hint}
        </span>
      )}
      {error?.length ? (
        <span className="field-error" id={`${name}-error`}>
          {error.map((text) => t(text)).join(' ')}
        </span>
      ) : null}
    </div>
  );
}
