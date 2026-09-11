import Anthropic from "@anthropic-ai/sdk";

// Claude answering over a document context. Sonnet is fast, but give large
// documents headroom.
export const maxDuration = 60;

/**
 * POST /api/ask
 *
 * Body: {
 *   sources:  { name: string; text: string }[]               // the documents
 *   question: string                                          // what to answer
 *   history:  { role: "user" | "assistant"; text: string }[]  // prior turns
 * }
 *
 * Returns { answer: string }. The answer is written to be read aloud, so it
 * stays conversational and avoids markdown.
 */

const INSTRUCTIONS = `You are a friendly voice assistant that answers the user's questions about their documents.

How to use the documents:
- When the documents are relevant, base your answer on them.
- If the documents don't contain the answer, say so briefly, then answer from general knowledge if you can — and make clear which part came from the documents and which is general knowledge.
- If no documents were provided, just answer the question normally.

Your answer is READ ALOUD by a text-to-speech voice, so write for the ear:
- Be conversational and natural, like you're talking to someone.
- Keep it concise — a few sentences is usually enough. Offer to go deeper if they'd like.
- Never use markdown, bullet points, headings, asterisks, code blocks, or emoji — they sound wrong out loud.
- Say numbers, units and abbreviations as words ("about five megabytes", not "~5 MB").
- Lead with the key answer, then add a little supporting detail if it helps.`;

// Keep total document text under this. ~400k chars is roughly 100k tokens —
// well inside the model's context window and keeps per-question cost sane.
const MAX_SOURCE_CHARS = 400_000;
const MAX_QUESTION_CHARS = 4_000;
const MAX_HISTORY_TURNS = 12;

interface RawSource {
  name?: unknown;
  text?: unknown;
}
interface RawHistoryItem {
  role?: unknown;
  text?: unknown;
}

export async function POST(request: Request) {
  let body: { sources?: unknown; question?: unknown; history?: unknown };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const question =
    typeof body.question === "string" ? body.question.trim() : "";
  if (!question) {
    return Response.json({ error: "A question is required" }, { status: 400 });
  }
  if (question.length > MAX_QUESTION_CHARS) {
    return Response.json(
      { error: `Question is too long (max ${MAX_QUESTION_CHARS} characters)` },
      { status: 400 },
    );
  }

  // --- Assemble the document context --------------------------------------
  const rawSources = Array.isArray(body.sources)
    ? (body.sources as RawSource[])
    : [];
  const docParts: string[] = [];
  let docChars = 0;
  for (const s of rawSources) {
    const text = typeof s?.text === "string" ? s.text.trim() : "";
    if (!text) continue;
    const name =
      typeof s?.name === "string" && s.name.trim()
        ? s.name.trim()
        : "Document";
    docChars += text.length;
    docParts.push(`=== ${name} ===\n${text}`);
  }
  if (docChars > MAX_SOURCE_CHARS) {
    return Response.json(
      {
        error: `Your documents are too large (${docChars.toLocaleString()} characters). Remove some or trim them — the limit is ${MAX_SOURCE_CHARS.toLocaleString()} characters.`,
      },
      { status: 413 },
    );
  }
  const docsText = docParts.join("\n\n");

  // --- Conversation history ------------------------------------------------
  const rawHistory = Array.isArray(body.history)
    ? (body.history as RawHistoryItem[])
    : [];
  const history: Anthropic.MessageParam[] = [];
  for (const h of rawHistory.slice(-MAX_HISTORY_TURNS)) {
    const role =
      h?.role === "assistant" ? "assistant" : h?.role === "user" ? "user" : null;
    const text = typeof h?.text === "string" ? h.text.trim() : "";
    if (!role || !text) continue;
    history.push({ role, content: text });
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return Response.json(
      { error: "ANTHROPIC_API_KEY is not configured" },
      { status: 500 },
    );
  }

  // --- System prompt — documents in a cached block so follow-ups are cheap -
  const system: Anthropic.TextBlockParam[] = [
    { type: "text", text: INSTRUCTIONS },
  ];
  if (docsText) {
    system.push({
      type: "text",
      text: `Here are the user's documents:\n\n${docsText}`,
      cache_control: { type: "ephemeral" },
    });
  }

  try {
    const client = new Anthropic({ apiKey });
    const message = await client.messages.create({
      model: "claude-sonnet-4-5",
      max_tokens: 2048,
      system,
      messages: [...history, { role: "user", content: question }],
    });

    const answer = message.content
      .filter((block): block is Anthropic.TextBlock => block.type === "text")
      .map((block) => block.text)
      .join("")
      .trim();

    if (!answer) {
      return Response.json(
        { error: "The assistant returned an empty answer" },
        { status: 502 },
      );
    }
    return Response.json({ answer });
  } catch (err) {
    console.error("ask error:", err);
    const msg = err instanceof Error ? err.message : "Failed to get an answer";
    return Response.json({ error: msg }, { status: 502 });
  }
}
