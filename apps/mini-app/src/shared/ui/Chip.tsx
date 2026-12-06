import type { ReactNode } from 'react';
import { cx } from '../lib/cx';
import styles from './Chip.module.scss';

interface ChipProps {
  selected: boolean;
  onClick: () => void;
  children: ReactNode;
}

/** A filter that is either on or off. */
export function Chip({ selected, onClick, children }: ChipProps) {
  return (
    <button
      type="button"
      className={cx(styles['chip'], selected && styles['selected'])}
      aria-pressed={selected}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/** A row of chips that scrolls sideways when it does not fit. */
export function ChipRow({ children, label }: { children: ReactNode; label: string }) {
  return (
    <div className={styles['row']} role="group" aria-label={label}>
      {children}
    </div>
  );
}
