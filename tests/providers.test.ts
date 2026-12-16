import { describe, expect, it } from "vitest";
import { AiError, parseJsonReply } from "@/lib/ai/providers";

describe("parseJsonReply", () => {
  it("parses plain JSON", () => {
    expect(parseJsonReply('{"text":"hello"}')).toEqual({ text: "hello" });
  });

  it("tolerates code fences and surrounding prose", () => {
    expect(parseJsonReply('Here you go:\n```json\n{"a": 1, "b": [2]}\n```\nDone.')).toEqual({ a: 1, b: [2] });
  });

  it("raises a friendly error for unusable replies", () => {
    expect(() => parseJsonReply("I cannot help with that")).toThrow(AiError);
    expect(() => parseJsonReply("{ not json }")).toThrow(/malformed/);
  });
});
