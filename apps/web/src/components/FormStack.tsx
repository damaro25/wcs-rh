import { Stack, type StackProps } from '@mantine/core';
import type { FormEvent, ReactNode } from 'react';

/**
 * A form laid out as a Stack. Browser validation is turned off so that every field error is shown
 * by the app, translated, instead of the browser's own bubble in the system language.
 */
export function FormStack({
  onSubmit,
  children,
  ...props
}: StackProps & { onSubmit(event: FormEvent): void; children: ReactNode }) {
  return (
    <form onSubmit={onSubmit} noValidate>
      <Stack {...props}>{children}</Stack>
    </form>
  );
}
