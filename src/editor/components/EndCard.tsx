import React from "react";
import {
  AbsoluteFill,
  interpolate,
  useCurrentFrame,
} from "remotion";
import { useBrand } from "../hooks/useBrand";

interface EndCardProps {
  ctaText?: string;
}

export const EndCard: React.FC<EndCardProps> = ({
  ctaText = "See full video in comments",
}) => {
  const frame = useCurrentFrame();
  const brand = useBrand();

  const scale = interpolate(frame, [0, 15], [0.5, 1.0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const opacity = interpolate(frame, [0, 10], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  return (
    <AbsoluteFill
      style={{
        display: "flex",
        alignItems: "flex-end",
        justifyContent: "center",
        paddingBottom: 80,
        pointerEvents: "none",
      }}
    >
      <div
        style={{
          transform: `scale(${scale})`,
          opacity,
          backgroundColor: brand.colors.accent,
          color: "#000000",
          fontFamily: brand.typography.title,
          fontSize: 36,
          fontWeight: "bold",
          padding: "16px 40px",
          borderRadius: 40,
          textAlign: "center",
          boxShadow: "0 4px 20px rgba(0,0,0,0.4)",
        }}
      >
        {ctaText}
      </div>
    </AbsoluteFill>
  );
};
