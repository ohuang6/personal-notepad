/** Hues for area chips — mid-saturation so they read in both themes. */
const AREA_HUES = ["#c8553d", "#5f8a4b", "#3b7ea1", "#8a5a9e", "#c08a2b", "#2f8f83", "#b5527a", "#6b6bd6", "#8a7a52"];

export function areaHue(area: string): string {
  let hash = 0;
  for (const char of area.toLowerCase()) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return AREA_HUES[Math.abs(hash) % AREA_HUES.length];
}

export function Ring({ ratio, complete, size = 34 }: { ratio: number; complete: boolean; size?: number }) {
  const radius = 14;
  const circumference = 2 * Math.PI * radius;
  return (
    <svg viewBox="0 0 34 34" width={size} height={size} className="shrink-0 -rotate-90" aria-hidden="true">
      <circle cx="17" cy="17" r={radius} fill="none" stroke="var(--line)" strokeWidth="3.5" />
      <circle
        cx="17"
        cy="17"
        r={radius}
        fill="none"
        stroke="var(--accent)"
        strokeWidth="3.5"
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={circumference * (1 - ratio)}
        className="transition-[stroke-dashoffset] duration-500"
      />
      {complete && (
        <path
          d="M12 17.5l3.5 3.5L22.5 13"
          fill="none"
          stroke="var(--accent)"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          transform="rotate(90 17 17)"
        />
      )}
    </svg>
  );
}
