import { test } from "vitest";
import { deepEqual as assertEquals } from "node:assert/strict";
import { extractProjectName } from "../routes/webhook.route.ts";

test("extractProjectName - URLからプロジェクト名を抽出", () => {
  const url = "https://scrapbox.io/my-project/SomePage";
  const projectName = extractProjectName(url);
  assertEquals(projectName, "my-project");
});
