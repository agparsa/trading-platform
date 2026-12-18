'use client';

import { cn } from '@tp/ui';
import type { DrawingTool } from '@/lib/chart-workspace';
import type { MessageKey } from '@/lib/messages';
import { useT } from '@/lib/use-locale';
import { ChartIcon, type ChartIconName } from './chart-icons';

/** What the pointer does on the chart: point, draw one of the tools, or measure. */
export type PointerTool = 'cursor' | 'measure' | DrawingTool;

const GROUPS: ReadonlyArray<
  ReadonlyArray<{ tool: PointerTool; icon: ChartIconName; label: MessageKey }>
> = [
  [{ tool: 'cursor', icon: 'cursor', label: 'chart.tool.cursor' }],
  [
    { tool: 'trend', icon: 'trend', label: 'chart.tool.trend' },
    { tool: 'ray', icon: 'ray', label: 'chart.tool.ray' },
    { tool: 'hline', icon: 'hline', label: 'chart.tool.hline' },
    { tool: 'vline', icon: 'vline', label: 'chart.tool.vline' },
  ],
  [
    { tool: 'rect', icon: 'rect', label: 'chart.tool.rect' },
    { tool: 'fib', icon: 'fib', label: 'chart.tool.fib' },
    { tool: 'measure', icon: 'measure', label: 'chart.tool.measure' },
  ],
];

/**
 * The drawing tools down the chart's left edge, as TradingView keeps them.
 *
 * One tool at a time; the chosen one is lit. After a drawing is placed the
 * pointer goes back to the crosshair, so a stray click never draws a second
 * line. Under the tools: show or hide the drawings, and remove them all
 * (after asking, in the button's own confirmation).
 */
export function DrawToolbar({
  tool,
  onTool,
  hidden,
  onHidden,
  count,
  onClear,
}: {
  tool: PointerTool;
  onTool: (tool: PointerTool) => void;
  hidden: boolean;
  onHidden: (hidden: boolean) => void;
  count: number;
  onClear: () => void;
}) {
  const t = useT();
  const button =
    'flex h-8 w-8 items-center justify-center rounded-md transition-colors duration-150';
  return (
    <div
      role="toolbar"
      aria-orientation="vertical"
      aria-label={t('chart.tools')}
      className="flex w-11 shrink-0 flex-col items-center gap-0.5 overflow-y-auto border-e border-terminal-border py-1.5 [scrollbar-width:none]"
    >
      {GROUPS.map((group, index) => (
        <div
          key={index}
          className={cn(
            'flex flex-col items-center gap-0.5',
            index === 0 ? null : 'mt-1 border-t border-terminal-border pt-1',
          )}
        >
          {group.map((item) => {
            const active = item.tool === tool;
            return (
              <button
                key={item.tool}
                type="button"
                onClick={() => onTool(active && item.tool !== 'cursor' ? 'cursor' : item.tool)}
                aria-pressed={active}
                title={t(item.label)}
                aria-label={t(item.label)}
                className={cn(
                  button,
                  active
                    ? 'bg-terminal-accent/10 text-terminal-accent'
                    : 'text-terminal-muted hover:bg-terminal-raised hover:text-terminal-text',
                )}
                data-tool={item.tool}
              >
                <ChartIcon name={item.icon} />
              </button>
            );
          })}
        </div>
      ))}
      <span className="flex-1" />
      <div className="mt-1 flex flex-col items-center gap-0.5 border-t border-terminal-border pt-1">
        <button
          type="button"
          onClick={() => onHidden(!hidden)}
          aria-pressed={hidden}
          title={hidden ? t('chart.showDrawings') : t('chart.hideDrawings')}
          aria-label={hidden ? t('chart.showDrawings') : t('chart.hideDrawings')}
          disabled={count === 0}
          className={cn(
            button,
            'disabled:opacity-30',
            hidden
              ? 'bg-terminal-accent/10 text-terminal-accent'
              : 'text-terminal-muted hover:bg-terminal-raised hover:text-terminal-text',
          )}
        >
          <ChartIcon name={hidden ? 'eye-off' : 'eye'} />
        </button>
        <button
          type="button"
          onClick={onClear}
          title={t('chart.clearDrawings', { count })}
          aria-label={t('chart.clearDrawings', { count })}
          disabled={count === 0}
          className={cn(
            button,
            'text-terminal-muted hover:bg-terminal-short/10 hover:text-terminal-short disabled:opacity-30',
          )}
        >
          <ChartIcon name="trash" />
        </button>
      </div>
    </div>
  );
}
