import { describe, it, expect } from "vitest";
import { escapeSsml, markersToSsml, rateStringToSpeakingRate } from "../../voice/google-tts.js";

describe("escapeSsml", () => {
  it("escapes & before < and >", () => {
    expect(escapeSsml("a & b")).toBe("a &amp; b");
    expect(escapeSsml("<tag>")).toBe("&lt;tag&gt;");
    expect(escapeSsml("a & <b>")).toBe("a &amp; &lt;b&gt;");
  });
  it("leaves plain text untouched", () => {
    expect(escapeSsml("hello world")).toBe("hello world");
  });
});

describe("markersToSsml", () => {
  it("wraps output in <speak>", () => {
    expect(markersToSsml("hi")).toBe("<speak>hi</speak>");
  });
  it("converts [pause] to 200ms break", () => {
    expect(markersToSsml("a[pause]b")).toBe('<speak>a<break time="200ms"/>b</speak>');
  });
  it("converts [pause:long] to 400ms break", () => {
    expect(markersToSsml("a[pause:long]b")).toBe('<speak>a<break time="400ms"/>b</speak>');
  });
  it("strips emotional markers", () => {
    expect(markersToSsml("[slow]text[/slow]")).toBe("<speak>text</speak>");
    expect(markersToSsml("[warm]hi[/warm]")).toBe("<speak>hi</speak>");
    expect(markersToSsml("[emphasis]X[/emphasis]")).toBe("<speak>X</speak>");
  });
  it("escapes raw special chars in narration text", () => {
    const result = markersToSsml("price < $10 & tax");
    expect(result).toBe("<speak>price &lt; $10 &amp; tax</speak>");
  });
  it("handles mixed markers and text", () => {
    const result = markersToSsml("[slow]hello[/slow][pause]world");
    expect(result).toBe('<speak>hello<break time="200ms"/>world</speak>');
  });
  it("collapses extra whitespace", () => {
    expect(markersToSsml("  a   b  ")).toBe("<speak>a b</speak>");
  });
});

describe("rateStringToSpeakingRate", () => {
  it("returns 1.0 for undefined", () => {
    expect(rateStringToSpeakingRate(undefined)).toBe(1.0);
  });
  it("returns 1.0 for unrecognized format", () => {
    expect(rateStringToSpeakingRate("foo")).toBe(1.0);
    expect(rateStringToSpeakingRate("1.5")).toBe(1.0);
  });
  it("converts positive percentage", () => {
    expect(rateStringToSpeakingRate("+25%")).toBeCloseTo(1.25);
    expect(rateStringToSpeakingRate("+0%")).toBeCloseTo(1.0);
    expect(rateStringToSpeakingRate("+100%")).toBeCloseTo(2.0);
  });
  it("converts negative percentage", () => {
    expect(rateStringToSpeakingRate("-10%")).toBeCloseTo(0.9);
    expect(rateStringToSpeakingRate("-50%")).toBeCloseTo(0.5);
  });
  it("converts bare percentage (no sign) as positive", () => {
    expect(rateStringToSpeakingRate("25%")).toBeCloseTo(1.25);
  });
  it("clamps to [0.25, 4.0]", () => {
    expect(rateStringToSpeakingRate("-100%")).toBe(0.25);
    expect(rateStringToSpeakingRate("+400%")).toBe(4.0);
  });
});
