/**
 * Cloudflare Pages Functions API
 * Simple POST endpoint to submit lead data to Brevo
 * 
 * Endpoint: POST /api/submit
 * Body: { email: string, firstName?: string }
 */

interface Env {
  BREVO_API_KEY?: string;
  BREVO_LIST_ID?: string;
}

interface SubmitRequest {
  email: string;
  firstName?: string;
}

interface BrevoResponse {
  id?: number;
  email?: string;
  message?: string;
}

const REPLY_TO = { email: "creators@ganjingworld.com", name: "Gan Jing Campus" };
const MAX_EMAIL_LENGTH = 254;
const MAX_NAME_LENGTH = 40;

/** Basic shape check: something@domain.tld, no spaces. */
function isValidEmail(email: unknown): email is string {
  return (
    typeof email === "string" &&
    email.length <= MAX_EMAIL_LENGTH &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  );
}

/**
 * Keep only characters that belong in a first name (letters, accents, spaces,
 * apostrophes, hyphens). The name is echoed into emails sent to whatever
 * address was typed in, so links, markup and dots must not get through, or
 * the form could be used to send spam from our Brevo account.
 */
function cleanFirstName(firstName: unknown): string | undefined {
  if (typeof firstName !== "string") return undefined;
  const cleaned = firstName
    .replace(/[^\p{L}\p{M}' -]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_NAME_LENGTH)
    .trim();
  return cleaned || undefined;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/**
 * Add contact to Brevo list
 */
async function addContactToBrevo(
  email: string,
  firstName: string | undefined,
  apiKey: string,
  listId: string
): Promise<boolean> {
  try {
    const response = await fetch("https://api.brevo.com/v3/contacts", {
      method: "POST",
      headers: {
        "api-key": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        email,
        attributes: {
          FIRSTNAME: firstName || "Parent",
        },
        listIds: [parseInt(listId)],
        updateEnabled: true,
      }),
    });

    if (!response.ok) {
      const error = await response.text();
      console.error(`[Brevo] Failed to add contact: ${error}`);
      return false;
    }

    const data: BrevoResponse = await response.json();
    console.log(`[Brevo] Contact added: ${data.id}`);
    return true;
  } catch (error) {
    console.error("[Brevo] Error adding contact:", error);
    return false;
  }
}

/**
 * Send guide email via Brevo transactional API
 */
async function sendGuideEmail(
  email: string,
  firstName: string | undefined,
  guideUrl: string,
  apiKey: string
): Promise<boolean> {
  try {
    const name = firstName || "Parent";
    const safeName = escapeHtml(name);
    const safeUrl = escapeHtml(guideUrl);
    const response = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        "api-key": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        to: [{ email, name }],
        sender: {
          name: "Gan Jing Campus",
          email: "noreply@ganjingcampus.org",
        },
        replyTo: REPLY_TO,
        subject: "Your 30-Minute Family Screen Reset Guide",
        htmlContent: `
          <h2>Hi ${safeName},</h2>
          <p>Thank you for your interest in the 30-Minute Family Screen Reset guide!</p>
          <p><a href="${safeUrl}" style="display:inline-block;background:#E79E24;color:#ffffff;padding:12px 24px;border-radius:999px;text-decoration:none;font-weight:bold">Download the guide (PDF)</a></p>
          <p>Or open this link: <a href="${safeUrl}">${safeUrl}</a></p>
          <p>We hope this resource helps your family build healthier digital habits.</p>
          <p>Best regards,<br>Gan Jing Campus Team</p>
        `,
      }),
    });

    if (!response.ok) {
      const error = await response.text();
      console.error(`[Brevo] Failed to send email: ${error}`);
      return false;
    }

    console.log(`[Brevo] Email sent to: ${email}`);
    return true;
  } catch (error) {
    console.error("[Brevo] Error sending email:", error);
    return false;
  }
}

/**
 * Main handler for POST /api/submit
 */
export async function onRequest(
  context: {
    request: Request;
    env: Env;
  }
): Promise<Response> {
  const { request, env } = context;

  // Only accept POST requests
  if (request.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json" },
    });
  }

  // Check for required environment variables
  const apiKey = env.BREVO_API_KEY;
  const listId = env.BREVO_LIST_ID;

  if (!apiKey || !listId) {
    console.error("[API] Missing Brevo credentials");
    return new Response(
      JSON.stringify({ error: "Server configuration error" }),
      {
        status: 500,
        headers: { "Content-Type": "application/json" },
      }
    );
  }

  try {
    // Parse request body
    const body: SubmitRequest = await request.json();
    const email = typeof body?.email === "string" ? body.email.trim() : "";
    const firstName = cleanFirstName(body?.firstName);

    // Validate email
    if (!isValidEmail(email)) {
      return new Response(
        JSON.stringify({ error: "Please enter a valid email address" }),
        {
          status: 400,
          headers: { "Content-Type": "application/json" },
        }
      );
    }

    const guideUrl =
      "https://drive.google.com/file/d/1MjRHcNaj8riFOgyb99DNzQ6tsnAUiZLa/view?usp=sharing";

    // Add contact to Brevo list
    const contactAdded = await addContactToBrevo(email, firstName, apiKey, listId);

    // If the contact wasn't saved, the lead would be lost — report a failure so
    // the form can ask the visitor to try again instead of showing "thank you".
    if (!contactAdded) {
      return new Response(
        JSON.stringify({ error: "We couldn't save your signup. Please try again." }),
        {
          status: 502,
          headers: { "Content-Type": "application/json" },
        }
      );
    }

    // Send guide email
    const emailSent = await sendGuideEmail(email, firstName, guideUrl, apiKey);

    // Return success response
    return new Response(
      JSON.stringify({
        success: true,
        contactAdded,
        emailSent,
        message: "Thank you! Check your email for the guide.",
      }),
      {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }
    );
  } catch (error) {
    console.error("[API] Error:", error);
    return new Response(
      JSON.stringify({ error: "Failed to process request" }),
      {
        status: 500,
        headers: { "Content-Type": "application/json" },
      }
    );
  }
}
