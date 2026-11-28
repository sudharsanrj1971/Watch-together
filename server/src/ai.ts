import { GoogleGenAI, Type } from '@google/genai';

export interface SummaryInputNote {
  authorName: string;
  timestampSec: number;
  text: string;
}

export interface SummaryInputFlag {
  authorName: string;
  timestampSec: number;
  topic?: string;
  upvoterIds?: string[];
}

export interface SummaryInputChat {
  authorName: string;
  text: string;
}

export interface GeneratedStudySummary {
  generatedAt: number;
  model: string;
  keyPoints: string[];
  struggleTopics: Array<{
    timestampSec: number;
    topic: string;
    reason: string;
    flagCount: number;
  }>;
  revisionChecklist: string[];
}

function formatSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

const PLACEHOLDER_KEYS = new Set([
  'your_gemini_api_key_here',
  'my_gemini_api_key',
  'replace_me',
  'changeme',
]);

export function getConfiguredGeminiApiKey(): string | null {
  const raw = process.env.GEMINI_API_KEY?.trim();
  if (!raw) return null;
  if (PLACEHOLDER_KEYS.has(raw.toLowerCase())) return null;
  return raw;
}

export function isGeminiSummaryConfigured(): boolean {
  return getConfiguredGeminiApiKey() !== null;
}

function getHttpStatusFromError(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const record = err as Record<string, unknown>;
  if (typeof record.status === 'number') return record.status;
  if (typeof record.statusCode === 'number') return record.statusCode;
  if (typeof record.code === 'number') return record.code;
  return undefined;
}

function isRetryableGeminiError(err: unknown): boolean {
  const status = getHttpStatusFromError(err);
  if (status !== undefined) {
    return status === 429 || status >= 500;
  }
  const msg = err instanceof Error ? err.message.toLowerCase() : '';
  return (
    msg.includes('fetch failed') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('socket hang up') ||
    msg.includes('resource_exhausted') ||
    msg.includes('unavailable')
  );
}

function formatGeminiErrorMessage(err: unknown): string {
  const status = getHttpStatusFromError(err);
  const rawMsg = err instanceof Error ? err.message : String(err ?? 'Unknown error');
  const upper = rawMsg.toUpperCase();

  if (status === 400 || upper.includes('API_KEY_INVALID')) {
    return 'Gemini API key is invalid or rejected by the upstream service.';
  }
  if (status === 403 || upper.includes('PERMISSION_DENIED')) {
    return 'Gemini API request was denied due to API key permissions.';
  }
  if (status === 429 || upper.includes('RESOURCE_EXHAUSTED')) {
    return 'Gemini AI quota or rate limit exceeded. Please try again shortly.';
  }
  if (status === 404 || upper.includes('NOT_FOUND')) {
    return 'Configured Gemini model was not found or is unavailable.';
  }
  return rawMsg || 'Failed to generate AI session summary.';
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

export async function generateStudySummary(params: {
  videoTitle: string;
  videoUrl: string;
  notes: SummaryInputNote[];
  flags: SummaryInputFlag[];
  chat: SummaryInputChat[];
}): Promise<GeneratedStudySummary> {
  const apiKey = getConfiguredGeminiApiKey();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the sync server.');
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const notesText =
    params.notes.length > 0
      ? params.notes
          .slice()
          .sort((a, b) => a.timestampSec - b.timestampSec)
          .map((n) => `[${formatSec(n.timestampSec)} (${Math.floor(n.timestampSec)}s)] ${n.authorName}: ${n.text}`)
          .join('\n')
      : 'No shared notes recorded.';

  const flagsText =
    params.flags.length > 0
      ? params.flags
          .slice()
          .sort((a, b) => a.timestampSec - b.timestampSec)
          .map((f) => {
            const count = Math.max(1, f.upvoterIds?.length ?? 1);
            return `[${formatSec(f.timestampSec)} (${Math.floor(f.timestampSec)}s)] ${f.authorName} (${count} people unsure)${f.topic ? ` — ${f.topic}` : ''}`;
          })
          .join('\n')
      : 'No doubt flags recorded.';

  const chatText =
    params.chat.length > 0
      ? params.chat
          .slice(-60)
          .map((c) => `${c.authorName}: ${c.text}`)
          .join('\n')
      : 'No chat messages recorded.';

  const prompt = [
    `Analyze this collaborative study session for "${params.videoTitle || 'Lecture Video'}".`,
    '',
    'SHARED TIMESTAMPED NOTES:',
    notesText,
    '',
    'DOUBT FLAGS (moments students flagged as confusing):',
    flagsText,
    '',
    'RECENT STUDY CHAT:',
    chatText,
    '',
    'Return a concise, actionable study summary containing:',
    '1. keyPoints: 4-7 crisp takeaways grounded in the notes and discussion.',
    '2. struggleTopics: clustered timestamps where students raised doubts (include timestampSec as integer seconds, topic title, brief reason, and flagCount).',
    '3. revisionChecklist: 4-7 concrete action items or practice questions to review.',
  ].join('\n');

  const model = 'gemini-4-hydrogen';
  const maxAttempts = 3;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          systemInstruction:
            'You are an expert academic study assistant summarizing a group lecture watch session. Be concise, accurate, and grounded strictly in the provided notes, doubt flags, and chat.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              keyPoints: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Key conceptual takeaways from the session.',
              },
              struggleTopics: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    timestampSec: { type: Type.INTEGER },
                    topic: { type: Type.STRING },
                    reason: { type: Type.STRING },
                    flagCount: { type: Type.INTEGER },
                  },
                  required: ['timestampSec', 'topic', 'reason', 'flagCount'],
                },
                description: 'Timestamps and topics where participants flagged confusion.',
              },
              revisionChecklist: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Actionable revision tasks and self-check items.',
              },
            },
            required: ['keyPoints', 'struggleTopics', 'revisionChecklist'],
          },
        },
      });

      const rawText = (response.text ?? '')
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      if (!rawText) {
        throw new Error('Gemini returned an empty summary response.');
      }

      const parsed = JSON.parse(rawText) as {
        keyPoints?: unknown[];
        struggleTopics?: Array<{
          timestampSec?: unknown;
          topic?: unknown;
          reason?: unknown;
          flagCount?: unknown;
        }>;
        revisionChecklist?: unknown[];
      };

      return {
        generatedAt: Date.now(),
        model,
        keyPoints: Array.isArray(parsed.keyPoints)
          ? parsed.keyPoints.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).slice(0, 10)
          : [],
        struggleTopics: Array.isArray(parsed.struggleTopics)
          ? parsed.struggleTopics.slice(0, 10).map((item) => ({
              timestampSec: Math.max(0, Math.floor(Number(item?.timestampSec) || 0)),
              topic: typeof item?.topic === 'string' ? item.topic : 'Topic',
              reason: typeof item?.reason === 'string' ? item.reason : '',
              flagCount: Math.max(1, Math.floor(Number(item?.flagCount) || 1)),
            }))
          : [],
        revisionChecklist: Array.isArray(parsed.revisionChecklist)
          ? parsed.revisionChecklist
              .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
              .slice(0, 10)
          : [],
      };
    } catch (err) {
      lastError = err;
      if (attempt < maxAttempts && isRetryableGeminiError(err)) {
        const backoffMs = 400 * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 150);
        await sleep(backoffMs);
        continue;
      }
      throw new Error(formatGeminiErrorMessage(err));
    }
  }

  throw new Error(formatGeminiErrorMessage(lastError));
}
