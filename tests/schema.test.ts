import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { GroundTruthDatasetSchema, loadGroundTruth } from "../bench/schema.js";

describe("GroundTruthDatasetSchema", () => {
  it("validates bench/ground_truth.example.json cleanly", async () => {
    const examplePath = path.resolve("bench/ground_truth.example.json");
    const raw = await readFile(examplePath, "utf8");
    const parsed = GroundTruthDatasetSchema.safeParse(JSON.parse(raw));
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data).toHaveLength(5);
    }
  });

  it("reports missing audio files in loadGroundTruth without throwing", async () => {
    const loaded = await loadGroundTruth("bench/ground_truth.example.json");
    expect(loaded.clips).toHaveLength(5);
    expect(loaded.missingFiles).toHaveLength(5);
  });

  it("rejects duplicate clip IDs and invalid categories", () => {
    const duplicate = [
      {
        id: "dup_1",
        file: "clips/a.webm",
        category: "slow_clear",
        referenceSinhala: "ඔව්",
        expectedMeaningEn: "Yes"
      },
      {
        id: "dup_1",
        file: "clips/b.webm",
        category: "invalid_category",
        referenceSinhala: "නෑ",
        expectedMeaningEn: "No"
      }
    ];
    const parsed = GroundTruthDatasetSchema.safeParse(duplicate);
    expect(parsed.success).toBe(false);
  });
});
