import React from 'react';
import { EmblemId, Person } from '../sim/types';

export function ClanEmblem({
  emblem,
  color,
  size = 20,
  emblems,
}: {
  emblem: EmblemId;
  color: string;
  size?: number;
  emblems?: { emblem: EmblemId; color: string }[];
}) {
  const path = (() => {
    switch (emblem) {
      case 'wolf':
        return 'M6 19L4 9l4-4 2 3h4l2-3 4 4-2 10-6 2-6-2z M9 12h1m4 0h1';
      case 'stag':
        return 'M12 20v-7m0 0c-3-1-5-3-5-6 0-2 1-3 1-3m4 9c3-1 5-3 5-6 0-2-1-3-1-3M9 6L6 3m9 3l3-3';
      case 'oak':
        return 'M12 20v-5m-4 5h8m-4-5c-4 0-6-2-6-5 0-2 1-4 3-5 1-2 5-2 6 0 2 1 3 3 3 5 0 3-2 5-6 5z';
      case 'hammer':
        return 'M14 4l6 6-3 3-6-6 3-3zm-2 5l-7 7 2 2 7-7';
      case 'crown':
        return 'M3 17l2-9 4 4 3-6 3 6 4-4 2 9H3zm1 3h16';
      case 'sun':
        return 'M12 16a4 4 0 100-8 4 4 0 000 8zm0-12v2m0 12v2M4 12h2m12 0h2M6.3 6.3l1.4 1.4m8.6 8.6l1.4 1.4m0-11.4l-1.4 1.4M7.7 16.3l-1.4 1.4';
      case 'wave':
        return 'M3 14c2-3 4-3 6 0s4 3 6 0 4-3 6 0M3 19c2-2 4-2 6 0s4 2 6 0 4-2 6 0';
      case 'sword':
        return 'M19 3l-2 6-8 8-2 2-3-3 2-2 8-8 5-3zM5 15l4 4';
      case 'owl':
        return 'M7 6l2 2h6l2-2v9c0 3-2 5-5 5s-5-2-5-5V6zm3 5h.01M14 11h.01M12 13v2';
      case 'wheat':
        return 'M12 21V5m0 4l-3-2m3 2l3-2m-3 5l-3-2m3 2l3-2m-3 5l-3-2m3 2l3-2';
      case 'flame':
        return 'M12 3c2 4 6 6 6 11a6 6 0 11-12 0c0-3 2-5 3-7 0 2 1 3 2 3 0-3 1-5 1-7z';
      case 'anchor':
        return 'M12 5a2 2 0 100-4 2 2 0 000 4zm0 0v14m-5-9h10M5 14a7 7 0 0014 0';
    }
  })();

  if (emblems?.length) {
    return <span className="inline-flex shrink-0 items-center gap-px rounded p-0.5"
      style={{ backgroundColor: color }} aria-label="Combined dynasty banner" role="img">
      {emblems.map((mark, i) => <ClanEmblem key={i} {...mark} size={Math.max(8, size - 5)} />)}
    </span>;
  }

  return (
    <span
      className="inline-flex items-center justify-center rounded shrink-0"
      style={{
        width: size + 8,
        height: size + 8,
        backgroundColor: color,
        color: '#ffffff',
      }}
      aria-hidden="true"
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d={path} />
      </svg>
    </span>
  );
}

export function PersonPortrait({
  person,
  clanColor,
  size = 48,
}: {
  person: Person;
  clanColor: string;
  size?: number;
}) {
  const hairColor =
    person.age >= 58
      ? '#d6d3d1'
      : person.gender === 'F'
        ? '#78350f'
        : '#451a03';
  const skinColor = '#f3cbb0';
  const skinShadow = '#dfa782';
  const isChild = person.age < 16;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      className="rounded border border-stone-200 bg-stone-100 shrink-0"
    >
      <defs>
        <linearGradient id={`bg-${person.id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={person.job === 'smith' ? '#451a03' : '#f3ede3'} />
          <stop offset="100%" stopColor={person.job === 'smith' ? '#1c1917' : '#e4dacb'} />
        </linearGradient>
      </defs>
      <rect width="64" height="64" fill={`url(#bg-${person.id})`} />

      {/* Subtle forge glow for smiths */}
      {person.job === 'smith' && (
        <circle cx="14" cy="48" r="18" fill="#f97316" fillOpacity="0.24" />
      )}

      {/* Shoulders & Tunic in clan color */}
      <path
        d="M12 64c0-13 8-20 20-20s20 7 20 20H12z"
        fill={person.job === 'priest' ? '#f5f5f4' : clanColor}
        stroke="#1c1917"
        strokeWidth="1.2"
      />
      <path d="M32 44c12 0 20 7 20 20H32V44z" fill="#000000" fillOpacity="0.16" />

      {/* Role torso attire */}
      {(person.job === 'smith' || person.job === 'builder') && (
        <path
          d="M21 46h22l2 18H19l2-18z"
          fill={person.job === 'smith' ? '#57280a' : '#92400e'}
          stroke="#1c1917"
          strokeWidth="1"
        />
      )}
      {person.job === 'chief' && (
        <path
          d="M15 47c4-3 10-4 17-4s13 1 17 4l-3 7c-4-2-9-3-14-3s-10 1-14 3l-3-7z"
          fill="#e7e5e4"
          stroke="#44403c"
          strokeWidth="1"
        />
      )}
      {person.job === 'healer' && (
        <path d="M26 45l6 11 6-11" fill="#ecfdf5" stroke="#059669" strokeWidth="1.2" />
      )}
      {person.job === 'warrior' && (
        <path
          d="M20 45h24v8H20z"
          fill="#94a3b8"
          fillOpacity="0.85"
          stroke="#1e293b"
          strokeWidth="1"
        />
      )}

      {/* Neck & Head */}
      <rect x="28" y="37" width="8" height="8" rx="2" fill={skinShadow} />
      <circle
        cx="32"
        cy="27"
        r={isChild ? 10.5 : 12}
        fill={skinColor}
        stroke="#1c1917"
        strokeWidth="1.1"
      />
      {/* Cheek cel-shadow */}
      <path
        d="M32 15a12 12 0 010 24c3-3 5-7 5-12s-2-9-5-12z"
        fill={skinShadow}
        fillOpacity="0.35"
      />

      {/* Hair / Headgear */}
      {person.job === 'farmer' ? (
        <g>
          <ellipse cx="32" cy="18" rx="18" ry="4.5" fill="#eab308" stroke="#451a03" strokeWidth="1" />
          <path d="M22 17c0-6 4-9 10-9s10 3 10 9H22z" fill="#facc15" stroke="#451a03" strokeWidth="1" />
        </g>
      ) : person.job === 'warrior' ? (
        <g>
          <path d="M19 25c0-8 5.5-13 13-13s13 5 13 13H19z" fill="#94a3b8" stroke="#1e293b" strokeWidth="1.1" />
          <rect x="30.5" y="13" width="3" height="10" fill="#475569" />
        </g>
      ) : person.job === 'priest' || person.job === 'healer' ? (
        <path
          d="M18 31c0-10 6-18 14-18s14 8 14 18c-3-6-7-9-14-9s-11 3-14 9z"
          fill={person.job === 'healer' ? '#065f46' : '#57534e'}
          stroke="#1c1917"
          strokeWidth="1"
        />
      ) : person.gender === 'F' ? (
        <g>
          <path
            d="M19 28c0-9 5.5-15 13-15s13 6 13 15c-2.5-5-6.5-7.5-13-7.5S21.5 23 19 28z"
            fill={hairColor}
            stroke="#1c1917"
            strokeWidth="0.9"
          />
          <path d="M18 28c-1 6 0 11 2 14M46 28c1 6 0 11-2 14" stroke={hairColor} strokeWidth="3.5" strokeLinecap="round" />
        </g>
      ) : (
        <path
          d="M20 25c1-8 5.5-12 12-12s11 4 12 12c-3-4-7-5.5-12-5.5S23 21 20 25z"
          fill={hairColor}
          stroke="#1c1917"
          strokeWidth="0.9"
        />
      )}

      {/* Eyes & Brows */}
      <circle cx="27.5" cy="27.5" r="1.5" fill="#1c1917" />
      <circle cx="36.5" cy="27.5" r="1.5" fill="#1c1917" />
      <path d="M25 24.5l4.5-.5M34.5 24l4.5.5" stroke="#451a03" strokeWidth="1.1" strokeLinecap="round" />

      {/* Expression */}
      {person.happiness >= 55 ? (
        <path d="M28 33c2 1.8 6 1.8 8 0" stroke="#78350f" strokeWidth="1.5" fill="none" strokeLinecap="round" />
      ) : (
        <path d="M28 34c2-1.2 6-1.2 8 0" stroke="#78350f" strokeWidth="1.5" fill="none" strokeLinecap="round" />
      )}

      {/* Chief Crown */}
      {person.job === 'chief' && (
        <path
          d="M22 15l3.5-5.5 6.5 4 6.5-4L42 15H22z"
          fill="#fbbf24"
          stroke="#78350f"
          strokeWidth="1"
        />
      )}

      {!person.alive && (
        <rect width="64" height="64" fill="#1c1917" fillOpacity="0.48" />
      )}
    </svg>
  );
}
