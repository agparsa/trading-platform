'use client';

import { cn } from '@tp/ui';
import { RESOLUTION_LABEL, isResolution } from '@tp/chart-core';
import {
  CHART_TYPES,
  STUDIES,
  STUDY_PERIOD,
  type ChartType,
  type StudyId,
} from '@/lib/chart-workspace';
import type { MessageKey } from '@/lib/messages';
import { useT } from '@/lib/use-locale';
import { Dropdown, MenuItem } from '../menu';
import { ChartIcon, type ChartIconName } from './chart-icons';

const TYPE_ICON: Readonly<Record<ChartType, ChartIconName>> = {
  candles: 'candles',
  bars: 'bars',
  line: 'line',
  area: 'area',
};

const TYPE_LABEL: Readonly<Record<ChartType, MessageKey>> = {
  candles: 'chart.type.candles',
  bars: 'chart.type.bars',
  line: 'chart.type.line',
  area: 'chart.type.area',
};

export const STUDY_LABEL: Readonly<Record<StudyId, MessageKey>> = {
  ma: 'chart.study.ma',
  ema: 'chart.study.ema',
  bb: 'chart.study.bb',
  volume: 'chart.study.volume',
  rsi: 'chart.study.rsi',
};

/** This platform's chart, or Bitycle's framed in its place. */
export type ChartSource = 'ours' | 'bitycle';
const CHART_SOURCES: readonly ChartSource[] = ['ours', 'bitycle'];

/** A toolbar button: quiet until pointed at, lit when it is the chosen one. */
export const toolButton =
  'flex h-7 shrink-0 items-center justify-center gap-1.5 rounded-md text-caption font-medium transition-colors duration-150 disabled:opacity-40';
const quiet = 'text-terminal-muted hover:bg-terminal-raised hover:text-terminal-text';
const lit = 'bg-terminal-accent/10 text-terminal-accent';

/**
 * The chart's top toolbar, as TradingView lays it out: the timeframes, the
 * chart type, the studies — then, at the far end, a picture of the chart and
 * full screen. Every control is named for a screen reader and a pointer tip.
 */
export function ChartToolbar({
  resolutions,
  resolution,
  onResolutionChange,
  chartType,
  onChartType,
  studies,
  onToggleStudy,
  onSnapshot,
  fullscreen,
  onFullscreen,
  badges,
  source = null,
}: {
  resolutions: readonly string[];
  resolution: string;
  onResolutionChange: (resolution: string) => void;
  chartType: ChartType;
  onChartType: (type: ChartType) => void;
  studies: readonly StudyId[];
  onToggleStudy: (id: StudyId) => void;
  onSnapshot: () => void;
  fullscreen: boolean;
  onFullscreen: () => void;
  /** Notes about the data — simulated, stale — at the toolbar's end. */
  badges?: React.ReactNode;
  /** Whose chart is shown, for an instrument with a second one; else no switch. */
  source?: { value: ChartSource; onChange: (source: ChartSource) => void } | null;
}) {
  const t = useT();
  const theirs = source?.value === 'bitycle';
  return (
    <div
      className="flex h-10 shrink-0 items-center gap-1 overflow-x-auto border-b border-terminal-border px-2 [scrollbar-width:none]"
      role="toolbar"
      aria-label={t('chart.toolbar')}
    >
      {source === null ? null : (
        <>
          <div
            role="group"
            aria-label={t('chart.source')}
            className="flex shrink-0 items-center gap-0.5 rounded-md bg-terminal-raised p-0.5"
          >
            {CHART_SOURCES.map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => source.onChange(value)}
                aria-pressed={value === source.value}
                className={cn(
                  'flex h-6 items-center rounded px-2 text-caption font-medium transition-colors duration-150',
                  value === source.value
                    ? 'bg-terminal-surface text-terminal-text'
                    : 'text-terminal-muted hover:text-terminal-text',
                )}
              >
                {t(value === 'ours' ? 'chart.sourceOurs' : 'chart.sourceBitycle')}
              </button>
            ))}
          </div>
          {theirs ? null : <Divider />}
        </>
      )}
      {theirs ? null : (
        <>
          <div role="group" aria-label={t('chart.timeframe')} className="flex items-center gap-0.5">
            {resolutions.map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => onResolutionChange(value)}
                aria-pressed={value === resolution}
                className={cn(
                  toolButton,
                  'numeric min-w-7 px-1.5 xl:min-w-8 xl:px-2',
                  value === resolution ? lit : quiet,
                )}
              >
                {isResolution(value) ? RESOLUTION_LABEL[value] : value}
              </button>
            ))}
          </div>

          <Divider />

          <Dropdown
            ariaLabel={`${t('chart.type')}: ${t(TYPE_LABEL[chartType])}`}
            title={t('chart.type')}
            buttonClassName={cn(toolButton, quiet, 'px-1.5')}
            testId="chart-type"
            label={
              <>
                <ChartIcon name={TYPE_ICON[chartType]} />
                <ChartIcon name="chevron" size={12} />
              </>
            }
          >
            {(close) =>
              CHART_TYPES.map((type) => (
                <MenuItem
                  key={type}
                  kind="radio"
                  checked={type === chartType}
                  icon={<ChartIcon name={TYPE_ICON[type]} />}
                  onSelect={() => {
                    onChartType(type);
                    close();
                  }}
                >
                  {t(TYPE_LABEL[type])}
                </MenuItem>
              ))
            }
          </Dropdown>

          <Dropdown
            title={t('chart.studies')}
            buttonClassName={cn(
              toolButton,
              studies.length > 0 ? 'text-terminal-text' : quiet,
              'px-2 hover:bg-terminal-raised',
            )}
            menuClassName="min-w-56"
            testId="chart-studies"
            label={
              <>
                <ChartIcon name="studies" />
                <span className="hidden xl:inline">{t('chart.studies')}</span>
                {studies.length === 0 ? null : (
                  <span className="numeric rounded-full bg-terminal-accent/10 px-1.5 text-label text-terminal-accent">
                    {studies.length}
                  </span>
                )}
              </>
            }
          >
            {() =>
              STUDIES.map((id) => (
                <MenuItem
                  key={id}
                  kind="checkbox"
                  checked={studies.includes(id)}
                  hint={STUDY_PERIOD[id] === 0 ? undefined : String(STUDY_PERIOD[id])}
                  onSelect={() => onToggleStudy(id)}
                >
                  {t(STUDY_LABEL[id])}
                </MenuItem>
              ))
            }
          </Dropdown>
        </>
      )}

      <span className="flex-1" />
      {badges}

      <Divider />
      {theirs ? null : (
        <button
          type="button"
          onClick={onSnapshot}
          title={t('chart.snapshot')}
          aria-label={t('chart.snapshot')}
          className={cn(toolButton, quiet, 'w-8')}
        >
          <ChartIcon name="camera" />
        </button>
      )}
      <button
        type="button"
        onClick={onFullscreen}
        title={fullscreen ? t('chart.exitFullscreen') : t('chart.fullscreen')}
        aria-label={fullscreen ? t('chart.exitFullscreen') : t('chart.fullscreen')}
        aria-pressed={fullscreen}
        className={cn(toolButton, quiet, 'w-8')}
      >
        <ChartIcon name={fullscreen ? 'collapse' : 'expand'} />
      </button>
    </div>
  );
}

export function Divider() {
  return <span aria-hidden className="mx-1 h-5 w-px shrink-0 bg-terminal-border" />;
}
