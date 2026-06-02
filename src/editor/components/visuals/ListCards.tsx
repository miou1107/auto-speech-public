import React from "react";
import { interpolate, useCurrentFrame, useVideoConfig, spring } from "remotion";
import { useBrand } from "../../hooks/useBrand";

interface ListCardsProps {
  items: string[];
  startDelay?: number;
}

/**
 * Render a list of bullet items as a horizontal card grid (for 2-4 items)
 * or vertical cards (for 5+). Each card has a big number, a key phrase pulled
 * from the bullet's first noun clause, and a subtitle with the rest.
 */
export const ListCards: React.FC<ListCardsProps> = ({
  items,
  startDelay = 0.4,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const brand = useBrand();

  if (!items || items.length === 0) return null;

  const startFrame = startDelay * fps;
  const isHorizontal = items.length <= 4;

  return (
    <div
      style={{
        width: "100%",
        display: "flex",
        flexDirection: isHorizontal ? "row" : "column",
        gap: isHorizontal ? 24 : 16,
        padding: "30px 30px",
        alignItems: "stretch",
        justifyContent: "center",
      }}
    >
      {items.map((item, idx) => {
        // Pull first segment (before colon, comma, etc) as key phrase
        const [keyRaw, ...rest] = item.split(/[:：,，、]/u);
        const key = keyRaw.trim();
        const sub = rest.join("、").trim();

        const cardDelay = startFrame + idx * fps * 0.28;
        const s = spring({
          frame: frame - cardDelay,
          fps,
          config: { damping: 14, stiffness: 130 },
        });
        const opacity = interpolate(s, [0, 1], [0, 1], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        });
        const translateY = interpolate(s, [0, 1], [40, 0], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        });

        const isLarge = isHorizontal;

        return (
          <div
            key={idx}
            style={{
              flex: 1,
              display: "flex",
              flexDirection: isHorizontal ? "column" : "row",
              alignItems: isHorizontal ? "center" : "flex-start",
              gap: isHorizontal ? 14 : 20,
              padding: isHorizontal ? "32px 20px" : "20px 28px",
              background: `linear-gradient(145deg, rgba(20,20,25,0.85) 0%, rgba(20,20,25,0.55) 100%)`,
              borderRadius: 20,
              border: `1px solid #E9B96E40`,
              boxShadow: `0 6px 30px rgba(0,0,0,0.6), inset 0 0 0 1px #E9B96E20`,
              opacity,
              transform: `translateY(${translateY}px)`,
              position: "relative",
              overflow: "hidden",
            }}
          >
            {/* Big number badge in background */}
            <div
              style={{
                position: "absolute",
                top: isHorizontal ? -10 : "50%",
                right: isHorizontal ? -10 : 20,
                transform: isHorizontal ? undefined : "translateY(-50%)",
                fontFamily: brand.typography.title,
                fontSize: isHorizontal ? 140 : 80,
                fontWeight: 900,
                color: `#E9B96E25`,
                lineHeight: 0.8,
                pointerEvents: "none",
                userSelect: "none",
              }}
            >
              {String(idx + 1).padStart(2, "0")}
            </div>

            {/* Key phrase — big, bright gold for dark bg */}
            <div
              style={{
                fontFamily: brand.typography.title,
                fontSize: isLarge ? 64 : 42,
                fontWeight: 900,
                color: "#E9B96E",
                lineHeight: 1.1,
                textShadow:
                  "0 3px 14px rgba(0,0,0,0.95), 0 1px 4px rgba(0,0,0,1)",
                WebkitTextStroke: "1.5px rgba(0,0,0,0.5)",
                paintOrder: "stroke fill",
                position: "relative",
                zIndex: 2,
              }}
            >
              {key}
            </div>

            {/* Subtitle */}
            {sub && (
              <div
                style={{
                  fontFamily: brand.typography.subtitle,
                  fontSize: isLarge ? 24 : 26,
                  color: "#FAF7F2",
                  lineHeight: 1.5,
                  fontWeight: 500,
                  textAlign: isHorizontal ? "center" : "left",
                  textShadow: "0 2px 10px rgba(0,0,0,0.95)",
                  position: "relative",
                  zIndex: 2,
                  maxWidth: isHorizontal ? "100%" : "70%",
                }}
              >
                {sub}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};
