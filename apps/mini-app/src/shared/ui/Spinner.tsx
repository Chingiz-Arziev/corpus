import { cx } from '../lib/cx';
import styles from './Spinner.module.scss';

export function Spinner({ size = 20, className }: { size?: number; className?: string }) {
  return (
    <span
      className={cx(styles['spinner'], className)}
      style={{ width: size, height: size }}
      role="progressbar"
      aria-busy="true"
    />
  );
}
