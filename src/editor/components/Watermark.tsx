import React from "react";
import { Img, staticFile } from "remotion";
import { useBrand } from "../hooks/useBrand";

/**
 * Render a brand watermark overlay if brand.watermark is set.
 * Position and opacity come from brand config.
 */
export const Watermark: React.FC = () => {
  const brand = useBrand();

  if (!brand.watermark) return null;

  const positionStyle: React.CSSProperties = (() => {
    switch (brand.watermark_position) {
      case "top-left":
        return { top: 32, left: 32 };
      case "top-right":
        return { top: 32, right: 32 };
      case "bottom-left":
        return { bottom: 32, left: 32 };
      case "bottom-right":
      default:
        return { bottom: 32, right: 32 };
    }
  })();

  return (
    <div
      style={{
        position: "absolute",
        ...positionStyle,
        opacity: brand.watermark_opacity,
        pointerEvents: "none",
        zIndex: 100,
      }}
    >
      <Img
        src={staticFile(brand.watermark)}
        style={{ width: 120, height: "auto", objectFit: "contain" }}
      />
    </div>
  );
};
