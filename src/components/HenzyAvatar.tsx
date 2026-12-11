import { memo, useId } from "react";

export type HenzyMood =
  | "idle"
  | "thinking"
  | "speaking"
  | "alert"
  | "success";

interface HenzyAvatarProps {
  mood?: HenzyMood;
  size?: "xs" | "sm" | "md" | "lg";
  className?: string;
}

const SIZE_PX: Record<NonNullable<HenzyAvatarProps["size"]>, number> = {
  xs: 24,
  sm: 32,
  md: 44,
  lg: 64,
};

const WAVE_BARS: Array<{ x: number; delayClass: string }> = [
  { x: 38, delayClass: "[animation-delay:0ms]" },
  { x: 43, delayClass: "[animation-delay:80ms]" },
  { x: 48, delayClass: "[animation-delay:160ms]" },
  { x: 53, delayClass: "[animation-delay:240ms]" },
  { x: 58, delayClass: "[animation-delay:320ms]" },
];

export const HenzyAvatar = memo(function HenzyAvatar({
  mood = "idle",
  size = "md",
  className = "",
}: HenzyAvatarProps) {
  const px = SIZE_PX[size];
  const uid = useId().replace(/:/g, "");

  const eyeAccent =
    mood === "alert"
      ? "#FBBF24"
      : mood === "success"
        ? "#34D399"
        : "#F4F4F5";

  const rimStroke =
    mood === "alert"
      ? "rgba(251, 191, 36, 0.55)"
      : mood === "success"
        ? "rgba(52, 211, 153, 0.55)"
        : "rgba(244, 244, 245, 0.24)";

  const isThinking = mood === "thinking";
  const isSpeaking = mood === "speaking";

  return (
    <div
      className={`relative shrink-0 select-none inline-flex items-center justify-center ${className}`}
      aria-label="Henzy"
    >
      <svg
        viewBox="0 0 96 96"
        width={px}
        height={px}
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <linearGradient
            id={`shell-${uid}`}
            x1="14"
            y1="8"
            x2="82"
            y2="88"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#27272A" />
            <stop offset="48%" stopColor="#121216" />
            <stop offset="100%" stopColor="#070709" />
          </linearGradient>
          <linearGradient
            id={`crest-${uid}`}
            x1="32"
            y1="8"
            x2="64"
            y2="34"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#FFFFFF" />
            <stop offset="100%" stopColor="#A1A1AA" />
          </linearGradient>
          <linearGradient
            id={`visor-${uid}`}
            x1="20"
            y1="30"
            x2="76"
            y2="68"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#0D0D12" />
            <stop offset="100%" stopColor="#030304" />
          </linearGradient>
        </defs>

        {/* Antenna Crest */}
        <path
          d="M48 9L48 18"
          stroke={`url(#crest-${uid})`}
          strokeWidth="3"
          strokeLinecap="round"
        />
        <circle cx="48" cy="8" r="3" fill={eyeAccent} />

        {/* Ear Fins */}
        <path
          d="M12 40C9 40 7 43 7 47V55C7 59 9 62 12 62H16V40H12Z"
          fill="#18181B"
          stroke="rgba(255,255,255,0.16)"
          strokeWidth="1.5"
        />
        <path
          d="M84 40C87 40 89 43 89 47V55C89 59 87 62 84 62H80V40H84Z"
          fill="#18181B"
          stroke="rgba(255,255,255,0.16)"
          strokeWidth="1.5"
        />

        {/* Chassis Head */}
        <rect
          x="15"
          y="18"
          width="66"
          height="64"
          rx="22"
          fill={`url(#shell-${uid})`}
          stroke={rimStroke}
          strokeWidth="1.8"
        />

        {/* Crown Accent */}
        <path
          d="M32 18.5H64"
          stroke={`url(#crest-${uid})`}
          strokeWidth="2.4"
          strokeLinecap="round"
          opacity="0.7"
        />

        {/* Recessed Visor */}
        <rect
          x="22"
          y="30"
          width="52"
          height="36"
          rx="13"
          fill={`url(#visor-${uid})`}
          stroke="rgba(255,255,255,0.12)"
          strokeWidth="1.2"
        />

        {/* Optical Eyes */}
        <g className={isThinking ? "henzy-eye-thinking" : undefined}>
          <rect
            x="31"
            y={mood === "alert" ? 43 : 40}
            width="10"
            height={mood === "alert" ? 6 : 11}
            rx="5"
            fill={eyeAccent}
          />
          <rect
            x="55"
            y={mood === "alert" ? 43 : 40}
            width="10"
            height={mood === "alert" ? 6 : 11}
            rx="5"
            fill={eyeAccent}
          />
        </g>

        {/* Mouth / Active Waveform */}
        {isSpeaking ? (
          <g>
            {WAVE_BARS.map((bar) => (
              <line
                key={bar.x}
                x1={bar.x}
                y1="57"
                x2={bar.x}
                y2="61"
                stroke={eyeAccent}
                strokeWidth="2"
                strokeLinecap="round"
                className={`henzy-wave-bar ${bar.delayClass}`}
              />
            ))}
          </g>
        ) : (
          <path
            d={mood === "success" ? "M41 58Q48 62 55 58" : "M42 59H54"}
            stroke={eyeAccent}
            strokeWidth="1.8"
            strokeLinecap="round"
            opacity="0.55"
          />
        )}

        {/* Base Collar Rim */}
        <path
          d="M36 74H60"
          stroke="rgba(255,255,255,0.22)"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </svg>
    </div>
  );
});
