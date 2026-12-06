import type { HTMLAttributes } from 'react';
import { cx } from '../lib/cx';
import styles from './Card.module.scss';

interface CardProps extends HTMLAttributes<HTMLDivElement> {
  /** Removes the inner padding, for cards that hold a list or a table. */
  flush?: boolean;
}

export function Card({ flush = false, className, ...rest }: CardProps) {
  return <div {...rest} className={cx(styles['card'], flush && styles['flush'], className)} />;
}
