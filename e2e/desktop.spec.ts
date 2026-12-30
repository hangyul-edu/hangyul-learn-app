import { expect, test } from "./support/app";

test("the build works in a desktop browser under the deployed headers", async ({ page, api, openSignedIn }) => {
  const response = page.waitForResponse((r) => r.url().endsWith("/home"));
  await openSignedIn("/home");
  expect((await response).headers()["content-security-policy"]).toContain("frame-ancestors 'none'");
  await expect(page.getByText("Welcome, Mina!")).toBeVisible();
  // ChannelTalk's script was let in, and booted.
  await expect
    .poll(() => page.evaluate(() => (window as { channelCommands?: string[] }).channelCommands ?? []))
    .toContain("boot");
  // The stream is opened with the member's token.
  await expect.poll(() => api.callsTo("GET /events/stream").length).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Classes" }).first().click();
  await expect(page).toHaveURL(/\/courses$/);
  await expect(page.getByText("Everyday Korean")).toBeVisible();
});

test("the checks these tests rely on do fail", async ({ page, api, openSignedIn }) => {
  await openSignedIn("/home");
  await expect(page.getByText("Welcome, Mina!")).toBeVisible();
  await page.evaluate(async () => {
    const script = document.createElement("script");
    script.textContent = "window.injected = true";
    document.head.append(script);
    await fetch("https://elsewhere.example/").catch(() => undefined);
    await fetch("https://api.e2e.invalid/not/an/endpoint").catch(() => undefined);
    await fetch("https://api.e2e.invalid/home-cards?colour=1").catch(() => undefined);
    setTimeout(() => {
      throw new Error("boom");
    });
  });
  await expect.poll(() => api.problems.join("\n")).toContain("boom");
  const problems = api.problems.join("\n");
  expect(problems).toMatch(/Content Security Policy/);
  expect(problems).toContain("GET /not/an/endpoint: not in the contract");
  expect(problems).toContain("GET /home-cards: sent without the token");
  expect(problems).toContain("GET /home-cards: query.colour: not in the contract");
  expect(await page.evaluate(() => "injected" in window)).toBe(false);
  api.problems = [];
});
