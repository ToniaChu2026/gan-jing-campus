/**
 * Tests for the /api/submit Cloudflare Pages Function (functions/api/submit.ts).
 * Kept outside functions/ because Cloudflare turns every file there into a route.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onRequest } from "../functions/api/submit";

const env = { BREVO_API_KEY: "test-key", BREVO_LIST_ID: "37" };

function post(body: unknown, method = "POST") {
  return new Request("https://ganjingcampus.org/api/submit", {
    method,
    headers: { "Content-Type": "application/json" },
    body: method === "GET" ? undefined : JSON.stringify(body),
  });
}

describe("POST /api/submit (Cloudflare Pages Function)", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ id: 1 }), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("rejects non-POST requests with 405", async () => {
    const res = await onRequest({ request: post(null, "GET"), env });
    expect(res.status).toBe(405);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns 500 when Brevo credentials are missing", async () => {
    const res = await onRequest({ request: post({ email: "a@b.com" }), env: {} });
    expect(res.status).toBe(500);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["", "notanemail"])("returns 400 for invalid email %j", async (email) => {
    const res = await onRequest({ request: post({ email }), env });
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("adds the contact and sends the guide email", async () => {
    const res = await onRequest({
      request: post({ email: "parent@example.com", firstName: "Ann" }),
      env,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ success: true, contactAdded: true, emailSent: true });

    const [contactUrl, contactInit] = fetchMock.mock.calls[0];
    expect(contactUrl).toBe("https://api.brevo.com/v3/contacts");
    expect(JSON.parse(contactInit.body)).toMatchObject({
      email: "parent@example.com",
      attributes: { FIRSTNAME: "Ann" },
      listIds: [37],
    });

    const [emailUrl, emailInit] = fetchMock.mock.calls[1];
    expect(emailUrl).toBe("https://api.brevo.com/v3/smtp/email");
    expect(JSON.parse(emailInit.body).to).toEqual([{ email: "parent@example.com", name: "Ann" }]);
    expect(JSON.parse(emailInit.body).htmlContent).toContain(
      "https://ganjingcampus.org/download/30-minute-family-screen-reset.pdf"
    );
  });

  it("strips links and markup from the first name before it reaches any email", async () => {
    const res = await onRequest({
      request: post({ email: "parent@example.com", firstName: '<a href="https://evil.example">Win</a> Ann' }),
      env,
    });
    expect(res.status).toBe(200);
    const contact = JSON.parse(fetchMock.mock.calls[0][1].body);
    const mail = JSON.parse(fetchMock.mock.calls[1][1].body);
    const name: string = contact.attributes.FIRSTNAME;
    expect(name).toMatch(/^[\p{L}' -]+$/u); // no <, >, quotes, ":", "/" or "." left
    expect(name.length).toBeLessThanOrEqual(40);
    expect(mail.to[0].name).toBe(name);
    expect(mail.htmlContent).not.toContain("evil.example");
    expect(mail.htmlContent).not.toContain("<a href=\"https://evil");
  });

  it("rejects malformed and overlong emails", async () => {
    for (const email of ["a@b", "a b@c.com", `${"x".repeat(250)}@b.com`, 42]) {
      const res = await onRequest({ request: post({ email }), env });
      expect(res.status).toBe(400);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sets a Reply-To that reaches the team", async () => {
    await onRequest({ request: post({ email: "parent@example.com" }), env });
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).replyTo).toEqual({
      email: "creators@ganjingworld.com",
      name: "Gan Jing Campus",
    });
  });

  it("returns an error (and sends no email) when the contact can't be saved", async () => {
    fetchMock.mockResolvedValue(new Response("boom", { status: 500 }));
    const res = await onRequest({ request: post({ email: "parent@example.com" }), env });
    expect(res.status).toBe(502);
    expect(await res.json()).toHaveProperty("error");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("still succeeds when the contact is saved but the email fails", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 1 }), { status: 201 }))
      .mockResolvedValueOnce(new Response("boom", { status: 500 }));
    const res = await onRequest({ request: post({ email: "parent@example.com" }), env });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ success: true, contactAdded: true, emailSent: false });
  });
});
