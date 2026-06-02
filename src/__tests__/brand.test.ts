import { describe, it, expect } from "vitest";
import { loadBrand } from "../brand/loader.js";
import { defaultBrand } from "../brand/defaults.js";
import { BrandKitSchema } from "../brand/schema.js";

describe("hook config", () => {
  it("defaults to disabled with 10s duration and 1.3s cut interval", () => {
    const result = BrandKitSchema.parse({ name: "test" });
    expect(result.hook.enabled).toBe(false);
    expect(result.hook.duration).toBe(10);
    expect(result.hook.cut_interval).toBeCloseTo(1.3);
  });

  it("clamps hook.duration to [5, 30]", () => {
    expect(() => BrandKitSchema.parse({ name: "t", hook: { duration: 4 } })).toThrow();
    expect(() => BrandKitSchema.parse({ name: "t", hook: { duration: 31 } })).toThrow();
    expect(BrandKitSchema.parse({ name: "t", hook: { duration: 5 } }).hook.duration).toBe(5);
    expect(BrandKitSchema.parse({ name: "t", hook: { duration: 30 } }).hook.duration).toBe(30);
  });

  it("hook.enabled=true is accepted from yaml-shaped input", () => {
    const result = BrandKitSchema.parse({ name: "t", hook: { enabled: true, duration: 8 } });
    expect(result.hook.enabled).toBe(true);
    expect(result.hook.duration).toBe(8);
  });
});

describe("BrandKit", () => {
  it("loads brand from yaml file", async () => {
    const brand = await loadBrand("brands/default");
    expect(brand.name).toBeTruthy();
    expect(brand.colors.primary).toBeDefined();
    expect(brand.intro.style).toBe("minimal");
    expect(brand.transitions.duration).toBeGreaterThan(0);
  });

  it("validates brand schema", () => {
    const result = BrandKitSchema.safeParse(defaultBrand);
    expect(result.success).toBe(true);
  });

  it("rejects invalid brand", () => {
    const result = BrandKitSchema.safeParse({ name: 123 });
    expect(result.success).toBe(false);
  });
});
