import React from 'react';
import Svg, { Circle, Path, Rect } from 'react-native-svg';

/**
 * The app's icons, drawn here as outlines on a 24-unit grid.
 *
 * Written for this app rather than taken from an icon font: a font is a
 * download and a licence for a dozen shapes, and these match the web
 * terminal's stroke weight.
 */
export type IconName =
  | 'quotes'
  | 'chart'
  | 'trade'
  | 'history'
  | 'more'
  | 'account'
  | 'bell'
  | 'user'
  | 'gear'
  | 'globe'
  | 'logout'
  | 'chevron'
  | 'wallet'
  | 'shield'
  | 'mail'
  | 'lock'
  | 'eye'
  | 'eyeOff'
  | 'ticket'
  | 'sun'
  | 'moon'
  | 'spark'
  | 'share'
  | 'search'
  | 'close'
  | 'plus'
  | 'minus'
  | 'check'
  | 'list'
  | 'table'
  | 'sliders'
  | 'sort'
  | 'scissors'
  | 'down'
  | 'phone'
  | 'fingerprint'
  | 'star'
  | 'starFull'
  | 'deposit'
  | 'withdraw'
  | 'transfer'
  | 'calendar'
  | 'curve'
  | 'info'
  | 'pencil'
  | 'clock'
  | 'coins';

const STAR = 'M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z';

/** The ones that are strokes and nothing else: each path as it is drawn. */
const OUTLINES: Readonly<Partial<Record<IconName, readonly string[]>>> = {
  phone: ['M8 3h8a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z', 'M10.5 18h3'],
  fingerprint: [
    'M12 11v2.5c0 2.6-.6 4.8-1.8 6.8',
    'M8.6 18.4c.6-1.5.9-3.1.9-4.9V11a2.5 2.5 0 0 1 5 0v2.5c0 2.4-.4 4.6-1.2 6.6',
    'M6.2 15.8c.2-.8.3-1.5.3-2.3V11a5.5 5.5 0 0 1 8.7-4.5M17.2 9.2c.2.6.3 1.2.3 1.8v2.5c0 1.5-.1 2.9-.4 4.3',
    'M4 12.5V11a8 8 0 0 1 3.2-6.4M9.6 3.4A8 8 0 0 1 20 11v2.5',
  ],
  star: [STAR],
  deposit: ['M12 4v10M8 10.5l4 4 4-4', 'M4.5 15v2.5a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V15'],
  withdraw: ['M12 14.5V4.5M8 8l4-4 4 4', 'M4.5 15v2.5a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V15'],
  transfer: ['M4 8.5h14M14.5 5l3.5 3.5L14.5 12', 'M20 15.5H6M9.5 12L6 15.5 9.5 19'],
  calendar: [
    'M5.5 5.5h13a1.5 1.5 0 0 1 1.5 1.5v11.5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5V7a1.5 1.5 0 0 1 1.5-1.5z',
    'M4 10h16M8.5 3.5v4M15.5 3.5v4',
  ],
  curve: ['M4 4v16h16', 'M7.5 15.5l3.5-4 3 2.5 5-6.5'],
  info: ['M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17z', 'M12 11v5M12 7.8h.01'],
  pencil: [
    'M4.5 19.5l1-4L16 5a1.8 1.8 0 0 1 2.6 0l.4.4a1.8 1.8 0 0 1 0 2.6L8.5 18.5z',
    'M14.5 6.5l3 3',
  ],
  clock: ['M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17z', 'M12 7.5V12h3.5'],
  coins: [
    'M9 5.5c3 0 5 .9 5 2s-2 2-5 2-5-.9-5-2 2-2 5-2z',
    'M4 7.5v4c0 1.1 2 2 5 2M14 7.5v2',
    'M15 11c3 0 5 .9 5 2s-2 2-5 2-5-.9-5-2 2-2 5-2z',
    'M10 13v4c0 1.1 2 2 5 2s5-.9 5-2v-4',
  ],
};

export function Icon({
  name,
  color,
  size = 22,
}: {
  name: IconName;
  color: string;
  size?: number;
}): React.ReactElement {
  const common = {
    stroke: color,
    strokeWidth: 1.8,
    fill: 'none',
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" accessibilityElementsHidden>
      {OUTLINES[name] !== undefined ? (
        <>
          {OUTLINES[name].map((d) => (
            <Path key={d} d={d} {...common} />
          ))}
        </>
      ) : name === 'starFull' ? (
        <Path d={STAR} {...common} fill={color} />
      ) : name === 'mail' ? (
        <>
          <Rect x="3" y="5.5" width="18" height="13" rx="2.5" {...common} />
          <Path d="M4 7.5l8 6 8-6" {...common} />
        </>
      ) : name === 'lock' ? (
        <>
          <Rect x="4.5" y="10.5" width="15" height="10" rx="2.5" {...common} />
          <Path d="M8 10.5V8a4 4 0 0 1 8 0v2.5M12 14.5v2" {...common} />
        </>
      ) : name === 'eye' || name === 'eyeOff' ? (
        <>
          <Path
            d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12z"
            {...common}
          />
          <Circle cx="12" cy="12" r="2.8" {...common} />
          {name === 'eyeOff' ? <Path d="M4 4l16 16" {...common} /> : null}
        </>
      ) : name === 'ticket' ? (
        <>
          <Path
            d="M4 7.5A1.5 1.5 0 0 1 5.5 6h13A1.5 1.5 0 0 1 20 7.5V10a2 2 0 0 0 0 4v2.5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 16.5V14a2 2 0 0 0 0-4z"
            {...common}
          />
          <Path d="M14 6v12" {...common} strokeDasharray="2 2" />
        </>
      ) : name === 'sun' ? (
        <>
          <Circle cx="12" cy="12" r="4" {...common} />
          <Path
            d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4"
            {...common}
          />
        </>
      ) : name === 'share' ? (
        <Path
          d="M12 15V4M8 7.5 12 4l4 3.5M6 11.5V18a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-6.5"
          {...common}
        />
      ) : name === 'search' ? (
        <>
          <Circle cx="10.8" cy="10.8" r="6.3" {...common} />
          <Path d="M15.5 15.5L20 20" {...common} />
        </>
      ) : name === 'close' ? (
        <Path d="M6.5 6.5l11 11M17.5 6.5l-11 11" {...common} />
      ) : name === 'plus' ? (
        <Path d="M12 5.5v13M5.5 12h13" {...common} />
      ) : name === 'minus' ? (
        <Path d="M5.5 12h13" {...common} />
      ) : name === 'check' ? (
        <Path d="M5 12.8l4.6 4.4L19 7.5" {...common} />
      ) : name === 'list' ? (
        <>
          <Path d="M9.5 6.5H20M9.5 12H20M9.5 17.5H20" {...common} />
          <Path d="M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01" {...common} strokeWidth={2.6} />
        </>
      ) : name === 'table' ? (
        <>
          <Rect x="3.5" y="5" width="17" height="14" rx="2.5" {...common} />
          <Path d="M3.5 10h17M10 10v9" {...common} />
        </>
      ) : name === 'sliders' ? (
        <>
          <Path d="M4 8h8M18 8h2M4 16h2M12 16h8" {...common} />
          <Circle cx="15" cy="8" r="2.6" {...common} />
          <Circle cx="9" cy="16" r="2.6" {...common} />
        </>
      ) : name === 'sort' ? (
        <Path d="M4 7h11M4 12h8M4 17h5M18 8v10M18 18l-2.6-2.6M18 18l2.6-2.6" {...common} />
      ) : name === 'scissors' ? (
        <>
          <Circle cx="12" cy="12" r="8" {...common} strokeDasharray="25 3" />
          <Path d="M12 4v16" {...common} strokeDasharray="3 3" />
        </>
      ) : name === 'down' ? (
        <Path d="M6.5 9.5L12 15l5.5-5.5" {...common} />
      ) : name === 'moon' ? (
        <Path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" {...common} />
      ) : name === 'spark' ? (
        <Path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" {...common} />
      ) : name === 'quotes' ? (
        <>
          <Path d="M4 6h10M4 12h16M4 18h12" {...common} />
          <Path d="M18 4l2 2-2 2" {...common} />
        </>
      ) : name === 'chart' ? (
        <>
          <Path d="M4 20V4M4 20h16" {...common} />
          <Rect x="7" y="9" width="3" height="7" rx="0.5" {...common} />
          <Rect x="12.5" y="6" width="3" height="8" rx="0.5" {...common} />
          <Path d="M8.5 7v2M8.5 16v2M14 4v2M14 14v3" {...common} />
        </>
      ) : name === 'trade' ? (
        <>
          <Path d="M7 4v16M7 4l-3 3M7 4l3 3" {...common} />
          <Path d="M17 20V4M17 20l-3-3M17 20l3-3" {...common} />
        </>
      ) : name === 'history' ? (
        <>
          <Circle cx="12" cy="12" r="8.5" {...common} />
          <Path d="M12 7.5V12l3 2" {...common} />
        </>
      ) : name === 'more' ? (
        <>
          <Circle cx="5.5" cy="12" r="1.3" {...common} />
          <Circle cx="12" cy="12" r="1.3" {...common} />
          <Circle cx="18.5" cy="12" r="1.3" {...common} />
        </>
      ) : name === 'account' ? (
        <>
          <Rect x="3" y="5" width="18" height="14" rx="2.5" {...common} />
          <Path d="M3 10h18M15 14.5h3" {...common} />
        </>
      ) : name === 'wallet' ? (
        <>
          <Rect x="3" y="6" width="18" height="13" rx="2.5" {...common} />
          <Path d="M16 12.5h2M6 6l9-3 1 3" {...common} />
        </>
      ) : name === 'bell' ? (
        <>
          <Path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15L6 16z" {...common} />
          <Path d="M10 20.5a2 2 0 0 0 4 0" {...common} />
        </>
      ) : name === 'user' ? (
        <>
          <Circle cx="12" cy="8.5" r="3.8" {...common} />
          <Path d="M4.5 20c1.2-3.8 4-5.5 7.5-5.5s6.3 1.7 7.5 5.5" {...common} />
        </>
      ) : name === 'shield' ? (
        <>
          <Path d="M12 21s7.5-3.6 7.5-10V5.5L12 3 4.5 5.5V11c0 6.4 7.5 10 7.5 10z" {...common} />
          <Path d="M9 12l2 2 4-4" {...common} />
        </>
      ) : name === 'gear' ? (
        <>
          <Circle cx="12" cy="12" r="3" {...common} />
          <Path
            d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8"
            {...common}
          />
        </>
      ) : name === 'globe' ? (
        <>
          <Circle cx="12" cy="12" r="8.5" {...common} />
          <Path
            d="M3.5 12h17M12 3.5c2.5 2.6 3.5 5.4 3.5 8.5s-1 5.9-3.5 8.5c-2.5-2.6-3.5-5.4-3.5-8.5s1-5.9 3.5-8.5z"
            {...common}
          />
        </>
      ) : name === 'logout' ? (
        <>
          <Path d="M14 4H6.5A1.5 1.5 0 0 0 5 5.5v13A1.5 1.5 0 0 0 6.5 20H14" {...common} />
          <Path d="M10 12h10M17 9l3 3-3 3" {...common} />
        </>
      ) : (
        <Path d="M9 6l6 6-6 6" {...common} />
      )}
    </Svg>
  );
}
