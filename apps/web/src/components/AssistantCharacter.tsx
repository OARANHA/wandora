import { useId } from 'react';

/**
 * Identidade visual da assistente do primeiro acesso.
 *
 * Planta única dos dois mascotes oficiais da casa: o mascote verde-lima da
 * Wandora (Ana) e o mascote azul/roxo do escritório (Félix). A geometria do
 * robô — cabeça, visor, olhos, touca de fios, orelhas em disco, tronco, braços,
 * pernas e botas — é exatamente a mesma nas duas variantes; mudam apenas a
 * paleta e a marca no emblema do peito (W da Wandora / infinito azul-roxo).
 * `felix` é a referência do escritório interativo; `ana` é a variante usada no
 * onboarding. Nada de robô novo, imagem externa ou escrita.
 */

export type AssistantCharacterVariant = 'felix' | 'ana';

export type AssistantCharacterPalette = {
  readonly brand: 'wandora' | 'elus';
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
  readonly markA: string;
  readonly markB: string;
  readonly markC: string;
};

export const ASSISTANT_CHARACTER_PALETTES: Readonly<Record<AssistantCharacterVariant, AssistantCharacterPalette>> = {
  felix: {
    brand: 'elus',
    shell: '#f7f5f0',
    shellShade: '#e3e0d9',
    joint: '#14151a',
    visor: '#04060a',
    eyeTop: '#c4f8ff',
    eyeMid: '#4fe4ff',
    eyeBottom: '#139fe8',
    brow: '#63e8ff',
    cheek: 'rgba(80,200,255,0.42)',
    mouthTop: '#b8f5ff',
    mouthBottom: '#1f9dff',
    hairA: '#008ffe',
    hairB: '#a532fb',
    ear: '#008ffe',
    earShade: '#0064d8',
    accent: '#008ffe',
    accent2: '#a532fb',
    emblem: '#080b12',
    emblemRing: '#1aa8ff',
    markA: '#00e8f8',
    markB: '#008ffe',
    markC: '#d13dff',
  },
  ana: {
    brand: 'wandora',
    shell: '#f7f5f0',
    shellShade: '#e3e0d9',
    joint: '#17181c',
    visor: '#08090b',
    eyeTop: '#f4ffb0',
    eyeMid: '#d9fa10',
    eyeBottom: '#a6d400',
    brow: '#d9fa10',
    cheek: 'rgba(190,230,20,0.45)',
    mouthTop: '#f2ff9e',
    mouthBottom: '#c8f000',
    hairA: '#d9ff08',
    hairB: '#b4e800',
    ear: '#d4fa03',
    earShade: '#9fc800',
    accent: '#e0f808',
    accent2: '#c0f000',
    emblem: '#0d1008',
    emblemRing: '#d9ff08',
    markA: '#e0f808',
    markB: '#c0f000',
    markC: '#98c800',
  },
};

const OUTLINE = '#0a0a0c';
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
  const markGradientId = `assistant-mark-${uid}`;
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
        <linearGradient id={markGradientId} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor={palette.markA} />
          <stop offset="0.5" stopColor={palette.markB} />
          <stop offset="1" stopColor={palette.markC} />
        </linearGradient>
      </defs>

      <ellipse cx="120" cy="284" rx="66" ry="9" fill={OUTLINE} opacity="0.14" />

      {/* pernas e botas */}
      <g>
        <rect x="87" y="224" width="23" height="36" rx="11" fill={palette.shell} stroke={OUTLINE} strokeWidth={STROKE} />
        <rect x="130" y="224" width="23" height="36" rx="11" fill={palette.shell} stroke={OUTLINE} strokeWidth={STROKE} />
        <rect x="75" y="250" width="42" height="27" rx="13" fill={palette.accent} stroke={OUTLINE} strokeWidth={STROKE} />
        <rect x="123" y="250" width="42" height="27" rx="13" fill={palette.accent2} stroke={OUTLINE} strokeWidth={STROKE} />
        <path d="M85 261 H101" stroke={palette.shell} strokeWidth="4.2" strokeLinecap="round" opacity="0.8" />
        <path d="M133 261 H149" stroke={palette.shell} strokeWidth="4.2" strokeLinecap="round" opacity="0.8" />
        <rect x="79" y="271" width="34" height="9" rx="4.5" fill={palette.joint} stroke={OUTLINE} strokeWidth={STROKE} />
        <rect x="127" y="271" width="34" height="9" rx="4.5" fill={palette.joint} stroke={OUTLINE} strokeWidth={STROKE} />
      </g>

      {/* braços */}
      <g>
        <circle cx="68" cy="166" r="12" fill={palette.joint} stroke={OUTLINE} strokeWidth={STROKE} />
        <circle cx="172" cy="166" r="12" fill={palette.joint} stroke={OUTLINE} strokeWidth={STROKE} />
        <rect x="47" y="164" width="25" height="48" rx="12" fill={palette.shell} stroke={OUTLINE} strokeWidth={STROKE} />
        <rect x="168" y="164" width="25" height="48" rx="12" fill={palette.shell} stroke={OUTLINE} strokeWidth={STROKE} />
        <rect x="47" y="199" width="25" height="12" rx="5" fill={palette.accent} stroke={OUTLINE} strokeWidth={STROKE} />
        <rect x="168" y="199" width="25" height="12" rx="5" fill={palette.accent2} stroke={OUTLINE} strokeWidth={STROKE} />
        <rect x="50" y="212" width="19" height="22" rx="9" fill={palette.shell} stroke={OUTLINE} strokeWidth={STROKE} />
        <rect x="171" y="212" width="19" height="22" rx="9" fill={palette.shell} stroke={OUTLINE} strokeWidth={STROKE} />
        <circle cx="59.5" cy="234" r="13" fill={palette.shell} stroke={OUTLINE} strokeWidth={STROKE} />
        <circle cx="180.5" cy="234" r="13" fill={palette.shell} stroke={OUTLINE} strokeWidth={STROKE} />
      </g>

      {/* quadril, tronco e pescoço */}
      <rect x="86" y="208" width="68" height="20" rx="9" fill={palette.joint} stroke={OUTLINE} strokeWidth={STROKE} />
      <rect x="80" y="148" width="80" height="74" rx="30" fill={palette.shell} stroke={OUTLINE} strokeWidth={STROKE} />
      <path d="M148 158 C160 170 161 196 147 210 C154 194 154 174 148 158 Z" fill={palette.shellShade} opacity="0.85" />
      <path d="M92 160 C88 168 88 180 91 190" fill="none" stroke="#ffffff" strokeWidth="5" strokeLinecap="round" opacity="0.7" />
      <rect x="102" y="132" width="36" height="19" rx="8" fill={palette.joint} stroke={OUTLINE} strokeWidth={STROKE} />

      {/* emblema do peito: marca da Wandora (W) ou do escritório (infinito) */}
      <circle cx="120" cy="182" r="19" fill={palette.emblem} stroke={OUTLINE} strokeWidth={STROKE} />
      <circle cx="120" cy="182" r="14.5" fill="none" stroke={palette.emblemRing} strokeWidth="2.4" opacity="0.9" />
      {palette.brand === 'wandora' ? (
        <path
          d="M109 173.5 L114.5 191 L120 179.5 L125.5 191 L131 173.5"
          fill="none"
          stroke={palette.markA}
          strokeWidth="5.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : (
        <path
          d="M120 182 C115 172 104 172 104 182 C104 192 115 192 120 182 C125 172 136 172 136 182 C136 192 125 192 120 182"
          fill="none"
          stroke={`url(#${markGradientId})`}
          strokeWidth="5.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}

      {/* orelhas em disco */}
      <circle cx="50" cy="92" r="19" fill={palette.ear} stroke={OUTLINE} strokeWidth={STROKE} />
      <circle cx="190" cy="92" r="19" fill={palette.ear} stroke={OUTLINE} strokeWidth={STROKE} />
      <circle cx="50" cy="92" r="9" fill={palette.earShade} stroke={OUTLINE} strokeWidth="4" />
      <circle cx="190" cy="92" r="9" fill={palette.accent2} stroke={OUTLINE} strokeWidth="4" />

      {/* cabeça e visor */}
      <rect x="54" y="34" width="132" height="108" rx="46" fill={palette.shell} stroke={OUTLINE} strokeWidth={STROKE} />
      <path d="M168 46 C182 60 185 94 173 124 C177 96 176 66 168 46 Z" fill={palette.shellShade} opacity="0.85" />
      <path d="M68 60 C64 72 64 86 68 98" fill="none" stroke="#ffffff" strokeWidth="5" strokeLinecap="round" opacity="0.75" />
      <rect x="72" y="54" width="96" height="68" rx="30" fill={palette.visor} stroke={OUTLINE} strokeWidth="5" />
      <rect x="77" y="59" width="86" height="58" rx="26" fill="none" stroke="#ffffff" strokeWidth="2" opacity="0.14" />
      <path d="M86 64 Q96 58 106 61" fill="none" stroke="#ffffff" strokeWidth="2.6" strokeLinecap="round" opacity="0.22" />

      {/* rosto: olhos, sobrancelhas, bochechas e boca */}
      <ellipse cx="102" cy="88" rx="14" ry="20" fill={palette.eyeMid} opacity="0.2" />
      <ellipse cx="138" cy="88" rx="14" ry="20" fill={palette.eyeMid} opacity="0.2" />
      <ellipse cx="102" cy="88" rx="10" ry="16" fill={`url(#${eyeGradientId})`} />
      <ellipse cx="138" cy="88" rx="10" ry="16" fill={`url(#${eyeGradientId})`} />
      <ellipse cx="105" cy="82" rx="3.2" ry="4.4" fill="#ffffff" opacity="0.95" />
      <ellipse cx="141" cy="82" rx="3.2" ry="4.4" fill="#ffffff" opacity="0.95" />
      <circle cx="98" cy="95" r="1.7" fill="#ffffff" opacity="0.5" />
      <circle cx="134" cy="95" r="1.7" fill="#ffffff" opacity="0.5" />
      <path d="M86 68 Q100 59 114 66" fill="none" stroke={palette.brow} strokeWidth="4.5" strokeLinecap="round" />
      <path d="M126 66 Q140 59 154 68" fill="none" stroke={palette.brow} strokeWidth="4.5" strokeLinecap="round" />
      <circle cx="85" cy="105" r="4.6" fill={palette.cheek} />
      <circle cx="155" cy="105" r="4.6" fill={palette.cheek} />
      <path d="M111 103 Q120 110 129 103 Q126 119 120 119 Q114 119 111 103 Z" fill={`url(#${mouthGradientId})`} />

      {/* touca de fios: mesma planta, dois tons */}
      <path d="M74 44 C62 36 54 24 58 10 C70 16 80 26 86 40 Z" fill={palette.hairB} stroke={OUTLINE} strokeWidth={STROKE} strokeLinejoin="round" />
      <path d="M84 42 C88 18 104 4 128 2 C124 16 130 28 142 40 Z" fill={palette.hairA} stroke={OUTLINE} strokeWidth={STROKE} strokeLinejoin="round" />
      <path d="M128 40 C140 26 154 18 168 16 C160 26 158 36 146 44 Z" fill={palette.hairB} stroke={OUTLINE} strokeWidth={STROKE} strokeLinejoin="round" />
      <path d="M103 26 C107 17 115 11 122 9" fill="none" stroke="#ffffff" strokeWidth="4" strokeLinecap="round" opacity="0.45" />
      <path d="M66 32 C68 28 72 25 76 23" fill="none" stroke="#ffffff" strokeWidth="3" strokeLinecap="round" opacity="0.35" />
      <path d="M139 32 C146 26 154 22 160 21" fill="none" stroke="#ffffff" strokeWidth="3" strokeLinecap="round" opacity="0.35" />
    </svg>
  );
}
