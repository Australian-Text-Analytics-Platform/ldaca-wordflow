import { ArrowLeft, ArrowRight, Search } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import InfoIcon from '@/components/help/InfoIcon';
import ReferenceIcon from '@/components/help/ReferenceIcon';
import { cn } from '@/lib/utils';
import logo from '@/logo.png';
import { externalLink } from '@/lib/externalLink';

/** Current project location and native application controls. */
export function DesktopNavigationHeaderView({
  tools,
  quickAccess,
  history,
  projectName,
  location,
  hasNativeTrafficLights,
}: {
  tools?: ReactNode;
  quickAccess?: ReactNode;
  history?: { canBack: boolean; canForward: boolean; back: () => void; forward: () => void };
  projectName: string;
  location: string[];
  hasNativeTrafficLights: boolean;
}) {
  const path = [projectName, ...location];
  return (
    <header
      data-testid="desktop-navigation-header"
      data-tauri-drag-region="deep"
      className={cn(
        'app-titlebar-backplane fixed inset-x-0 top-0 z-30 grid h-(--desktop-titlebar-height) select-none grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 pr-2 text-[var(--vscode-titleBar-activeForeground)]',
        hasNativeTrafficLights ? 'pl-[78px] pr-[78px]' : 'pl-2',
      )}
    >
      <div className="flex min-w-0 items-center gap-0.5 overflow-hidden whitespace-nowrap pr-14">
        <a
          href="https://sih.tools/wordflow"
          onClick={externalLink}
          target="_blank"
          rel="noopener noreferrer"
          data-tauri-drag-region="false"
          className="truncate text-[15px] leading-none font-semibold"
        >
          Wordflow
        </a>
        <span
          data-testid="desktop-header-about-control"
          data-tauri-drag-region="false"
          className="flex shrink-0"
        >
          <InfoIcon
            targetKey="general.overview"
            label="About Wordflow"
            className="size-[22px] text-[var(--vscode-icon-foreground)]"
            iconClassName="!size-[18px]"
          />
        </span>
        <span
          data-testid="desktop-header-citation-control"
          data-tauri-drag-region="false"
          className="flex shrink-0"
        >
          <ReferenceIcon
            targetKey="general.platform"
            label="Cite LDaCA Wordflow"
            className="size-[22px] text-[var(--vscode-icon-foreground)]"
            iconClassName="!size-[18px]"
          />
        </span>
        <span className="ml-1 text-[13px] leading-none text-description max-[1100px]:hidden">
          by
        </span>
        <a
          href="https://www.ldaca.edu.au"
          onClick={externalLink}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="LDaCA website"
          data-tauri-drag-region="false"
        >
          <img
            src={logo}
            alt="LDaCA Logo"
            className="ml-1.5 h-[28px] w-auto shrink-0 object-contain max-[1100px]:hidden"
          />
        </a>
      </div>

      <div className="relative flex min-w-0 items-center">
        {history && (
          <div
            role="navigation"
            aria-label="Navigation history"
            data-tauri-drag-region="false"
            className="absolute right-full mr-1 flex items-center gap-0.5"
          >
            <Button
              variant="ghost"
              size="icon"
              aria-label="Go back"
              disabled={!history.canBack}
              onClick={history.back}
              data-tauri-drag-region="false"
              className="size-[22px]"
            >
              <ArrowLeft />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Go forward"
              disabled={!history.canForward}
              onClick={history.forward}
              data-tauri-drag-region="false"
              className="size-[22px]"
            >
              <ArrowRight />
            </Button>
          </div>
        )}
        <nav
          aria-label="Current location"
          data-tauri-drag-region="false"
          title={path.join(' ▸ ')}
          className="flex h-[22px] w-[38vw] max-w-[600px] min-w-24 items-center justify-center gap-1.5 overflow-hidden rounded-md border border-[var(--vscode-commandCenter-border)] bg-[var(--vscode-commandCenter-background)] text-[13px] text-[var(--vscode-commandCenter-foreground)]"
        >
          {quickAccess ?? (
            <>
              <Search
                data-testid="desktop-header-search-icon"
                className="size-[18px] shrink-0 opacity-80"
              />
              <ol className="flex min-w-0 items-center gap-1.5">
                {path.map((part, index) => (
                  <li key={index} className="flex min-w-0 items-center gap-1.5">
                    {index > 0 && (
                      <span aria-hidden="true" className="shrink-0 opacity-60">
                        ▸
                      </span>
                    )}
                    <span
                      className="truncate"
                      aria-current={index === path.length - 1 ? 'page' : undefined}
                    >
                      {part}
                    </span>
                  </li>
                ))}
              </ol>
            </>
          )}
        </nav>
      </div>

      <div className="absolute right-2 top-1/2 flex min-w-0 -translate-y-1/2 items-center justify-end">
        {tools}
      </div>
    </header>
  );
}
