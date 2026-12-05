import { motion } from "motion/react";
import { useId } from "react";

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
  xs: 26,
  sm: 34,
  md: 50,
  lg: 88,
};

export function HenzyAvatar({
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
        : "rgba(244, 244, 245, 0.28)";

  const isThinking = mood === "thinking";
  const isSpeaking = mood === "speaking";

  return (
    <motion.div
      animate={{
        y: mood === "thinking" ? [0, -2.5, 0] : [0, -1.8, 0],
      }}
      transition={{
        duration: mood === "thinking" ? 1.5 : 3.4,
        repeat: Infinity,
        ease: "easeInOut",
      }}
      whileHover={{ scale: 1.04 }}
      style={{ width: px, height: px }}
      className={`relative shrink-0 select-none ${className}`}
      aria-label="Henzy character"
    >
      <svg
        viewBox="0 0 96 96"
        width={px}
        height={px}
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="overflow-visible"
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
            <stop offset="45%" stopColor="#121216" />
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

        {/* Subtle Antenna / Signal Crest */}
        <motion.g
          animate={
            isThinking
              ? { rotate: [-4, 4, -4] }
              : { rotate: [0, 0] }
          }
          transition={{ duration: 1.1, repeat: Infinity, ease: "easeInOut" }}
          style={{ originX: "48px", originY: "20px" }}
        >
          <path
            d="M48 9L48 18"
            stroke={`url(#crest-${uid})`}
            strokeWidth="3"
            strokeLinecap="round"
          />
          <motion.circle
            cx="48"
            cy="8"
            r="3.2"
            fill={eyeAccent}
            animate={{
              opacity: isThinking || isSpeaking ? [0.45, 1, 0.45] : [0.75, 1, 0.75],
            }}
            transition={{
              duration: isThinking ? 0.8 : 2.6,
              repeat: Infinity,
              ease: "easeInOut",
            }}
          />
        </motion.g>

        {/* Tactician Ear Fins */}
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

        {/* Sculpted Obsidian Chassis Head */}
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

        {/* Brushed Silver Crown Accent */}
        <path
          d="M32 18.5H64"
          stroke={`url(#crest-${uid})`}
          strokeWidth="2.4"
          strokeLinecap="round"
          opacity="0.7"
        />

        {/* Recessed Obsidian Visor */}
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

        {/* Expressive Animated Optical Eyes */}
        <motion.g
          animate={
            isThinking
              ? { x: [-3.5, 3.5, -3.5] }
              : { x: 0 }
          }
          transition={{
            duration: 1.4,
            repeat: isThinking ? Infinity : 0,
            ease: "easeInOut",
          }}
        >
          {/* Left Eye */}
          <motion.rect
            x="31"
            y={mood === "alert" ? 43 : 40}
            width="10"
            height={mood === "alert" ? 6 : 11}
            rx="5"
            fill={eyeAccent}
            animate={
              mood === "idle" || mood === "speaking"
                ? {
                    scaleY: [1, 1, 0.1, 1, 1],
                  }
                : { scaleY: 1 }
            }
            transition={{
              duration: 4.2,
              times: [0, 0.45, 0.48, 0.51, 1],
              repeat: Infinity,
              ease: "easeInOut",
            }}
            style={{ originY: "45.5px" }}
          />
          {/* Right Eye */}
          <motion.rect
            x="55"
            y={mood === "alert" ? 43 : 40}
            width="10"
            height={mood === "alert" ? 6 : 11}
            rx="5"
            fill={eyeAccent}
            animate={
              mood === "idle" || mood === "speaking"
                ? {
                    scaleY: [1, 1, 0.1, 1, 1],
                  }
                : { scaleY: 1 }
            }
            transition={{
              duration: 4.2,
              times: [0, 0.45, 0.48, 0.51, 1],
              repeat: Infinity,
              ease: "easeInOut",
            }}
            style={{ originY: "45.5px" }}
          />
        </motion.g>

        {/* Visor Micro-Voice Waveform / Spine Line */}
        {isSpeaking ? (
          <g>
            {[38, 43, 48, 53, 58].map((xPos, idx) => (
              <motion.line
                key={xPos}
                x1={xPos}
                y1="57"
                x2={xPos}
                y2="61"
                stroke={eyeAccent}
                strokeWidth="2"
                strokeLinecap="round"
                animate={{
                  scaleY: [0.5, 1.5, 0.6],
                }}
                transition={{
                  duration: 0.48,
                  delay: idx * 0.08,
                  repeat: Infinity,
                  ease: "easeInOut",
                }}
                style={{ originY: "59px" }}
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
    </motion.div>
  );
}
