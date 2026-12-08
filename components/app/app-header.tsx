import Image from 'next/image';
import { cn } from '@/lib/shadcn/utils';

export function AppHeader({ visionEnabled }: { visionEnabled: boolean }) {
  return (
    <header
      className={cn(
        'fixed top-[env(safe-area-inset-top)] left-0 z-50 items-center justify-between px-2 py-1.5 sm:px-6 md:top-0 md:flex md:w-full md:p-6',
        visionEnabled ? 'flex' : 'hidden'
      )}
    >
      <div className="flex items-center gap-2">
        <a
          target="_blank"
          rel="noopener noreferrer"
          href="https://livekit.io"
          className="scale-100 transition-transform duration-300 hover:scale-110"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/lk-logo.svg" alt="LiveKit Logo" className="block size-6 dark:hidden" />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/lk-logo-dark.svg" alt="LiveKit Logo" className="hidden size-6 dark:block" />
        </a>
        {visionEnabled && (
          <>
            <span aria-hidden="true" className="text-muted-foreground font-mono text-sm">
              +
            </span>
            <a
              href="https://www.vlmrun.com/about"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Video models by VLM Run"
              className="transition-transform duration-300 hover:scale-110"
            >
              <Image
                src="/vlm-run-logo.svg"
                alt="VLM Run"
                width={34}
                height={26}
                className="block dark:brightness-0 dark:invert"
              />
            </a>
          </>
        )}
      </div>
      <span className="text-foreground hidden font-mono text-xs font-bold tracking-wider uppercase md:inline">
        Built with{' '}
        <a
          target="_blank"
          rel="noopener noreferrer"
          href="https://docs.livekit.io/agents"
          className="underline underline-offset-4"
        >
          LiveKit Agents
        </a>
      </span>
    </header>
  );
}
