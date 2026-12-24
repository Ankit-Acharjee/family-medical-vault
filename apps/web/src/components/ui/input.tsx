import * as React from 'react';
import { cn } from '../../lib/utils';

export function Input({
  className,
  type,
  ...props
}: React.ComponentProps<'input'>) {
  return (
    <input
      type={type}
      className={cn(
        // 16px on small screens prevents mobile focus zoom; 14px from `sm` up.
        'flex min-h-11 w-full min-w-0 rounded-lg border border-input bg-card px-3 py-2 text-base text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-70 sm:text-sm',
        className,
      )}
      {...props}
    />
  );
}
