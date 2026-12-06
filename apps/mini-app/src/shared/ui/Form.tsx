import {
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
  useId,
} from 'react';
import { cx } from '../lib/cx';
import styles from './Form.module.scss';

interface FieldProps {
  label: string;
  hint?: string;
  error?: string | null;
  /** Shown next to the label, e.g. a character counter. */
  aside?: ReactNode;
  children: (ids: { id: string; describedBy: string | undefined }) => ReactNode;
}

/** A labelled form control with an optional hint and error. */
export function Field({ label, hint, error, aside, children }: FieldProps) {
  const id = useId();
  const noteId = `${id}-note`;
  const note = error ?? hint;
  return (
    <div className={styles['field']}>
      <div className={styles['label-row']}>
        <label className={styles['label']} htmlFor={id}>
          {label}
        </label>
        {aside && <span className={styles['aside']}>{aside}</span>}
      </div>
      {children({ id, describedBy: note ? noteId : undefined })}
      {note && (
        <p id={noteId} className={cx(styles['note'], error && styles['note-error'])} role={error ? 'alert' : undefined}>
          {note}
        </p>
      )}
    </div>
  );
}

type TextInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange'> & {
  onChange: (value: string) => void;
  invalid?: boolean;
};

export function TextInput({ onChange, invalid, className, ...rest }: TextInputProps) {
  return (
    <input
      {...rest}
      className={cx(styles['control'], invalid && styles['invalid'], className)}
      aria-invalid={invalid || undefined}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

type TextAreaProps = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'onChange'> & {
  onChange: (value: string) => void;
  invalid?: boolean;
};

export function TextArea({ onChange, invalid, className, rows = 4, ...rest }: TextAreaProps) {
  return (
    <textarea
      {...rest}
      rows={rows}
      className={cx(styles['control'], styles['textarea'], invalid && styles['invalid'], className)}
      aria-invalid={invalid || undefined}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

type SelectProps<T extends string> = Omit<SelectHTMLAttributes<HTMLSelectElement>, 'onChange' | 'value'> & {
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (value: T) => void;
};

export function Select<T extends string>({ value, options, onChange, className, ...rest }: SelectProps<T>) {
  return (
    <select
      {...rest}
      className={cx(styles['control'], styles['select'], className)}
      value={value}
      onChange={(event) => onChange(event.target.value as T)}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

interface ToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  hint?: string;
  disabled?: boolean;
}

/** A checkbox with its label; the whole row is the tap target. */
export function Checkbox({ checked, onChange, label, hint, disabled }: ToggleProps) {
  return (
    <label className={cx(styles['toggle'], disabled && styles['toggle-disabled'])}>
      <input
        type="checkbox"
        className={styles['checkbox']}
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className={styles['toggle-text']}>
        <span>{label}</span>
        {hint && <span className={styles['toggle-hint']}>{hint}</span>}
      </span>
    </label>
  );
}
