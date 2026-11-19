/**
 * The Free chip on the lecture tab's series cards and on the series page's
 * lesson thumbnails is catalog copy (`courses.freeChip`), not English written
 * into the markup, so the Korean app does not carry a string that only the
 * English catalog should decide.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ko } from "../i18n/locales/ko";
import { en } from "../i18n/locales/en";

const FILES = ["src/screens/Courses.tsx", "src/screens/lectureHome/CourseSection.tsx"];

describe("the Free chip", () => {
  it.each(FILES)("%s takes its label from the catalog", (file) => {
    const source = readFileSync(file, "utf8");
    expect(source).not.toMatch(/>\s*Free\s*</);
    expect(source).toContain('t("courses.freeChip")');
  });

  it("is in both catalogs", () => {
    expect(ko.courses.freeChip).toBeTruthy();
    expect(en.courses.freeChip).toBe("Free");
  });
});
