import { useId } from 'react';

/**
 * Identidade visual da assistente do primeiro acesso.
 *
 * A planta é a mesma do assistente do escritório interativo 3D (cabeça
 * arredondada, visor escuro com olhos brilhantes, touca de fios, orelhas em
 * disco, emblema no peito e botas robustas). Aqui não há robô novo: as duas
 * variantes compartilham exatamente a mesma geometria e mudam só a paleta.
 * `felix` mantém as cores originais do escritório; `ana` é a variante de cor
 * usada no onboarding.
 */

export type AssistantCharacterVariant = 'felix' | 'ana';

export type AssistantCharacterPalette = {
  readonly shell: string;
  readonly shellShade: string;
  readonly joint: string;
  readonly visor: string;
  readonly eyeTop: string;
  readonly eyeMid: string;
  readonly eyeBottom: string;
  readonly brow: string;
  readonly cheek: string;
  readonly mouthTop: string;
  readonly mouthBottom: string;
  readonly hairA: string;
  readonly hairB: string;
  readonly ear: string;
  readonly earShade: string;
  readonly accent: string;
  readonly accent2: string;
  readonly emblem: string;
  readonly emblemRing: string;
};

export const ASSISTANT_CHARACTER_PALETTES: Readonly<Record<AssistantCharacterVariant, AssistantCharacterPalette>> = {
  felix: {
    shell: '#f6f3ec',
    shellShade: '#e6e2d9',
    joint: '#cfcbc2',
    visor: '#04060a',
    eyeTop: '#c9f7ff',
    eyeMid: '#63e1ff',
    eyeBottom: '#2b9dff',
    brow: '#7fe7ff',
    cheek: 'rgba(80,200,255,0.42)',
    mouthTop: '#b3f4ff',
    mouthBottom: '#2a7dff',
    hairA: '#1d74ff',
    hairB: '#8a3dff',
    ear: '#1f7dff',
    earShade: '#1a6dff',
    accent: '#1d74ff',
    accent2: '#8a3dff',
    emblem: '#04060a',
    emblemRing: '#63e1ff',
  },
  ana: {
    shell: '#f6f3ec',
    shellShade: '#e6e2d9',
    joint: '#cfcbc2',
    visor: '#09090b',
    eyeTop: '#f4ffb8',
    eyeMid: '#d2e823',
    eyeBottom: '#86b300',
    brow: '#d2e823',
    cheek: 'rgba(210,232,35,0.5)',
    mouthTop: '#efffb0',
    mouthBottom: '#9dbf00',
    hairA: '#d2e823',
    hairB: '#7ea814',
    ear: '#d2e823',
    earShade: '#a8cc1a',
    accent: '#d2e823',
    accent2: '#7ea814',
    emblem: '#09090b',
    emblemRing: '#d2e823',
  },
};

const OUTLINE = '#09090b';
const STROKE = 6.5;

export function AssistantCharacter({
  variant = 'ana',
  className,
  decorative = false,
  title,
}: {
  variant?: AssistantCharacterVariant;
  className?: string;
  decorative?: boolean;
  title?: string;
}) {
  const palette = ASSISTANT_CHARACTER_PALETTES[variant];
  const uid = useId().replace(/:/g, '');
  const eyeGradientId = `assistant-eye-${uid}`;
  const mouthGradientId = `assistant-mouth-${uid}`;
  const label = title ?? (variant === 'felix' ? 'Félix, assistente do escritório' : 'Ana, assistente comercial digital');

  return (
    <svg
      viewBox="0 0 240 300"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      role={decorative ? undefined : 'img'}
      aria-hidden={decorative ? true : undefined}
      aria-label={decorative ? undefined : label}
      data-testid={`assistant-character-${variant}`}
    >
      <defs>
        <linearGradient id={eyeGradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={palette.eyeTop} />
          <stop offset="0.5" stopColor={palette.eyeMid} />
          <stop offset="1" stopColor={palette.eyeBottom} />
        </linearGradient>
        <linearGradient id={mouthGradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={palette.mouthTop} />
          <stop offset="1" stopColor={palette.mouthBottom} />
        </linearGradient>
      </defs>

      <ellipse cx="120" cy="282" rx="62" ry="9" fill={OUTLINE} opacity="0.14" />

      {/* pernas e botas */}
      <g>
        <rect x="88" y="222" width="22" height="40" rx="10" fill={palette.shell} stroke={OUTLINE} strokeWidth={STROKE} />
        <rect x="130" y="222" width="22" height="40" rx="10" fill={palette.shell} stroke={OUTLINE} strokeWidth={STROKE} />
        <rect x="80" y="250" width="35" height="25" rx="11" fill={palette.accent} stroke={OUTLINE} strokeWidth={STROKE} />
        <rect x="125" y="250" width="35" height="25" rx="11" fill={palette.accent} stroke={OUTLINE} strokeWidth={STROKE} />
        <path d="M88 259 H100" stroke={palette.shell} strokeWidth="4" strokeLinecap="round" opacity="0.75" />
        <path d="M140 259 H152" stroke={palette.shell} strokeWidth="4" strokeLinecap="round" opacity="0.75" />
        <rect x="83" y="270" width="29" height="8" rx="4" fill={palette.joint} stroke={OUTLINE} strokeWidth={STROKE} />
        <rect x="128" y="270" width="29" height="8" rx="4" fill={palette.joint} stroke={OUTLINE} strokeWidth={STROKE} />
      </g>

      {/* braços */}
      <g>
        <circle cx="66" cy="169" r="12" fill={palette.joint} stroke={OUTLINE} strokeWidth={STROKE} />
        <circle cx="174" cy="169" r="12" fill={palette.joint} stroke={OUTLINE} strokeWidth={STROKE} />
        <rect x="48" y="168" width="24" height="52" rx="12" fill={palette.shell} stroke={OUTLINE} strokeWidth={STROKE} />
        <rect x="168" y="168" width="24" height="52" rx="12" fill={palette.shell} stroke={OUTLINE} strokeWidth={STROKE} />
        <rect x="48" y="206" width="24" height="11" rx="5" fill={palette.accent} stroke={OUTLINE} strokeWidth={STROKE} />
        <rect x="168" y="206" width="24" height="11" rx="5" fill={palette.accent} stroke={OUTLINE} strokeWidth={STROKE} />
        <circle cx="60" cy="229" r="13" fill={palette.shell} stroke={OUTLINE} strokeWidth={STROKE} />
        <circle cx="180" cy="229" r="13" fill={palette.shell} stroke={OUTLINE} strokeWidth={STROKE} />
      </g>

      {/* quadril e tronco */}
      <rect x="94" y="212" width="52" height="16" rx="8" fill={palette.joint} stroke={OUTLINE} strokeWidth={STROKE} />
      <rect x="80" y="148" width="80" height="72" rx="30" fill={palette.shell} stroke={OUTLINE} strokeWidth={STROKE} />
      <path d="M148 158 C160 170 161 196 147 210 C154 194 154 174 148 158 Z" fill={palette.shellShade} opacity="0.85" />
      <path d="M92 160 C88 168 88 180 91 190" fill="none" stroke="#ffffff" strokeWidth="5" strokeLinecap="round" opacity="0.7" />

      {/* emblema do peito */}
      <circle cx="120" cy="181" r="19" fill={palette.emblem} stroke={OUTLINE} strokeWidth={STROKE} />
      <circle cx="120" cy="181" r="14.5" fill="none" stroke={palette.emblemRing} strokeWidth="2.4" opacity="0.9" />
      <g fill="none" strokeWidth="4.2" strokeLinecap="round">
        <rect x="105" y="174" width="17" height="9" rx="4.5" transform="rotate(-28 113.5 178.5)" stroke={palette.accent} />
        <rect x="118" y="174" width="17" height="9" rx="4.5" transform="rotate(28 126.5 178.5)" stroke={palette.accent2} />
      </g>

      {/* pescoço */}
      <rect x="100" y="134" width="40" height="18" rx="8" fill={palette.joint} stroke={OUTLINE} strokeWidth={STROKE} />
      <path d="M105 143 H135" stroke={palette.accent} strokeWidth="4" strokeLinecap="round" opacity="0.9" />

      {/* orelhas em disco */}
      <circle cx="50" cy="92" r="19" fill={palette.ear} stroke={OUTLINE} strokeWidth={STROKE} />
      <circle cx="190" cy="92" r="19" fill={palette.ear} stroke={OUTLINE} strokeWidth={STROKE} />
      <circle cx="50" cy="92" r="9" fill={palette.earShade} stroke={OUTLINE} strokeWidth="4" />
      <circle cx="190" cy="92" r="9" fill={palette.earShade} stroke={OUTLINE} strokeWidth="4" />

      {/* cabeça e visor */}
      <rect x="54" y="34" width="132" height="108" rx="46" fill={palette.shell} stroke={OUTLINE} strokeWidth={STROKE} />
      <path d="M168 46 C182 60 185 94 173 124 C177 96 176 66 168 46 Z" fill={palette.shellShade} opacity="0.85" />
      <rect x="72" y="54" width="96" height="68" rx="30" fill={palette.visor} stroke={OUTLINE} strokeWidth="5" />
      <rect x="77" y="59" width="86" height="58" rx="26" fill="none" stroke="#ffffff" strokeWidth="2" opacity="0.14" />

      {/* rosto: olhos, sobrancelhas, bochechas e boca */}
      <ellipse cx="102" cy="88" rx="14" ry="20" fill={palette.eyeMid} opacity="0.2" />
      <ellipse cx="138" cy="88" rx="14" ry="20" fill={palette.eyeMid} opacity="0.2" />
      <ellipse cx="102" cy="88" rx="10" ry="16" fill={`url(#${eyeGradientId})`} />
      <ellipse cx="138" cy="88" rx="10" ry="16" fill={`url(#${eyeGradientId})`} />
      <ellipse cx="105" cy="82" rx="3" ry="4.2" fill="#ffffff" opacity="0.92" />
      <ellipse cx="141" cy="82" rx="3" ry="4.2" fill="#ffffff" opacity="0.92" />
      <path d="M86 68 Q100 59 114 66" fill="none" stroke={palette.brow} strokeWidth="4.5" strokeLinecap="round" />
      <path d="M126 66 Q140 59 154 68" fill="none" stroke={palette.brow} strokeWidth="4.5" strokeLinecap="round" />
      <circle cx="86" cy="106" r="5" fill={palette.cheek} />
      <circle cx="154" cy="106" r="5" fill={palette.cheek} />
      <path d="M111 105 Q120 114 129 105 Q125 119 120 119 Q115 119 111 105 Z" fill={`url(#${mouthGradientId})`} />

      {/* touca de fios: mesma planta, dois tons */}
      <path d="M74 44 C62 36 54 24 58 10 C70 16 80 26 86 40 Z" fill={palette.hairB} stroke={OUTLINE} strokeWidth={STROKE} strokeLinejoin="round" />
      <path d="M84 42 C88 18 104 4 128 2 C124 16 130 28 142 40 Z" fill={palette.hairA} stroke={OUTLINE} strokeWidth={STROKE} strokeLinejoin="round" />
      <path d="M128 40 C140 26 154 18 168 16 C160 26 158 36 146 44 Z" fill={palette.hairA} stroke={OUTLINE} strokeWidth={STROKE} strokeLinejoin="round" />
      <path d="M103 26 C107 17 115 11 122 9" fill="none" stroke="#ffffff" strokeWidth="4" strokeLinecap="round" opacity="0.45" />
    </svg>
  );
}
