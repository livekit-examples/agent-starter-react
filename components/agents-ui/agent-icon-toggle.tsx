'use client';

import { type ComponentProps, type ReactNode, useEffect, useState } from 'react';
import { CircleAlertIcon, LoaderIcon } from 'lucide-react';
import { Toggle } from '@/components/ui/toggle';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/shadcn/utils';

/** What went wrong, and how to fix it. */
export interface AgentIconToggleError {
  label: string;
  hint: string;
}

/**
 * Describes why a device couldn't start: "blocked" when the browser denied it (a
 * `NotAllowedError`), "not found" when there's none (a `NotFoundError`), "unavailable" otherwise.
 * Returns `undefined` without an error.
 *
 * @example
 * ```ts
 * describeMediaError('Microphone', error); // { label: 'Microphone blocked', hint: '…' }
 * ```
 */
export function describeMediaError(
  name: string,
  error: unknown,
  labels: {
    blocked?: string;
    blockedHint?: string;
    notFound?: string;
    notFoundHint?: string;
    unavailable?: string;
    unavailableHint?: string;
  } = {}
): AgentIconToggleError | undefined {
  if (error === undefined || error === null) return undefined;
  // Browsers reject with a DOMException, which isn't always an `Error`
  const errorName = typeof error === 'object' && 'name' in error ? error.name : undefined;
  if (errorName === 'NotAllowedError') {
    return {
      label: labels.blocked ?? `${name} blocked`,
      hint: labels.blockedHint ?? "Allow it in your browser's site settings.",
    };
  }
  if (errorName === 'NotFoundError') {
    return {
      label: labels.notFound ?? `No ${name.toLowerCase()} found`,
      hint: labels.notFoundHint ?? 'Connect one, then try again.',
    };
  }
  return {
    label: labels.unavailable ?? `${name} unavailable`,
    hint: labels.unavailableHint ?? 'Press to try again.',
  };
}

/**
 * Props for the AgentIconToggle component.
 */
export type AgentIconToggleProps = Omit<ComponentProps<typeof Toggle>, 'defaultPressed'> & {
  /**
   * The icon, which a spinner replaces while pending. Children follow it.
   */
  icon?: ReactNode;
  /**
   * What went wrong, marked with a badge, shown in a tooltip and announced to screen readers. To show the same error
   * again after a retry, set `pending` while the retry runs or clear the error when it starts.
   */
  error?: AgentIconToggleError;
  /**
   * The tooltip to show when there's no error, such as the button's name.
   */
  tooltip?: ReactNode;
  /**
   * Shows a spinner in place of the icon and ignores presses, without taking focus from the button.
   * `aria-disabled` ignores presses the same way, without the spinner. Prefer it to `disabled`
   * when the button has an error to show, since a disabled button can't show its tooltip.
   * @defaultValue false
   */
  pending?: boolean;
};

/**
 * An icon toggle with a tooltip that says what went wrong. The tooltip opens when an error follows
 * a press, so it shows on touch screens too, and screen readers announce the error.
 * It has no styles or LiveKit state of its own: `AgentTrackToggle` and `AgentComposerMicrophone`
 * build on it.
 *
 * @extends ComponentProps<typeof Toggle>
 *
 * @example
 * ```tsx
 * <AgentIconToggle
 *   pressed={enabled}
 *   onPressedChange={setEnabled}
 *   error={describeMediaError('Microphone', error)}
 *   icon={<MicIcon />}
 *   aria-label="Microphone"
 * />
 * ```
 */
export function AgentIconToggle({
  icon,
  error,
  tooltip,
  pending = false,
  pressed = false,
  onPressedChange,
  children,
  className,
  ...props
}: AgentIconToggleProps) {
  const [tooltipOpen, setTooltipOpen] = useState(false);
  const ignorePresses =
    pending || props['aria-disabled'] === true || props['aria-disabled'] === 'true';
  const errorKey = error && `${error.label}. ${error.hint}`;
  // Tooltips don't open on touch, so show an error that follows a press. The press settles when
  // `pressed` changes, or when an error comes that is new: a different one, or any after `pending`
  // or a cleared error.
  const [press, setPress] = useState<{ pressed: boolean; errorKey?: string; reset: boolean }>();
  useEffect(() => {
    if (!press) return;
    if (pending || !errorKey) {
      if (!press.reset) setPress({ ...press, reset: true });
    } else if (press.reset || errorKey !== press.errorKey) {
      setTooltipOpen(true);
      setPress(undefined);
      return;
    }
    if (pressed !== press.pressed) setPress(undefined);
  }, [press, pending, pressed, errorKey]);

  const shownError = pending ? undefined : error;
  const content = shownError ? (
    <>
      <span className="font-medium">{shownError.label}</span>
      <span>{shownError.hint}</span>
    </>
  ) : (
    tooltip
  );

  // The tooltip stays mounted so the button keeps focus when an error comes or goes
  return (
    // Errors show at once; a plain tooltip waits, so it doesn't flash along a toolbar
    <TooltipProvider delayDuration={shownError ? 0 : 500}>
      <Tooltip open={content != null && tooltipOpen} onOpenChange={setTooltipOpen}>
        <TooltipTrigger asChild>
          <Toggle
            pressed={pressed}
            // The tooltip trigger would otherwise replace `data-state`, which styles use
            data-state={pressed ? 'on' : 'off'}
            data-error={error ? '' : undefined}
            aria-busy={pending || undefined}
            onPressedChange={
              ignorePresses
                ? undefined
                : (next) => {
                    setPress({ pressed, errorKey, reset: false });
                    onPressedChange?.(next);
                  }
            }
            {...props}
            // Ignore presses; `disabled` would drop keyboard focus and the tooltip
            aria-disabled={ignorePresses || undefined}
            className={cn('relative aria-busy:cursor-progress', className)}
          >
            {pending ? (
              <LoaderIcon className="animate-spin motion-reduce:animate-[spin_3s_linear_infinite]" />
            ) : (
              icon
            )}
            {children}
            {/* Marks the error after its tooltip closes. Above a neighbor the button joins. */}
            {shownError && (
              <CircleAlertIcon
                aria-hidden
                className="fill-destructive text-background absolute -top-1.5 -right-1.5 z-10 size-4!"
              />
            )}
          </Toggle>
        </TooltipTrigger>
        {content != null && (
          <TooltipContent className="flex max-w-72 flex-col gap-0.5">{content}</TooltipContent>
        )}
      </Tooltip>
      {/* Changing a focused button's name is rarely announced, so announce errors here. It empties
          while pending, so the same error is announced again after a retry. */}
      <span role="status" className="sr-only">
        {shownError ? errorKey : ''}
      </span>
    </TooltipProvider>
  );
}
