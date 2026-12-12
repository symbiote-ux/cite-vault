import { GoogleGenAI, Type } from '@google/genai';
import { getEnv } from '../config/env';

let aiClient: GoogleGenAI | undefined;

function getAiClient(): GoogleGenAI {
  const env = getEnv();
  if (!env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY is required for embeddings and summarization');
  }
  return (aiClient ??= new GoogleGenAI({ apiKey: env.GEMINI_API_KEY }));
}

export interface DocumentSummary {
  summary: string;
  suggestedQuestions: string[];
}

export async function embedTexts(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];
  const env = getEnv();
  const ai = getAiClient();
  const vectors: number[][] = [];

  for (let i = 0; i < texts.length; i += 20) {
    const batch = texts.slice(i, i + 20);
    const res = await ai.models.embedContent({
      model: env.GEMINI_EMBED_MODEL,
      contents: batch,
      config: { outputDimensionality: 768 },
    });

    for (const item of res.embeddings ?? []) {
      if (!item.values || item.values.length !== 768) {
        throw new Error('Expected 768-dimensional embedding from Gemini');
      }
      vectors.push(item.values);
    }
  }

  return vectors;
}

export async function summarizeDocument(sampleText: string): Promise<DocumentSummary> {
  const env = getEnv();
  const ai = getAiClient();
  const boundedSample = sampleText.slice(0, 18000);

  const res = await ai.models.generateContent({
    model: env.GEMINI_CHAT_MODEL,
    contents: [
      {
        role: 'user',
        parts: [
          {
            text:
              'Summarize this document in 2-4 concise sentences and suggest 3 specific starter questions a reader could ask about it.\n\n' +
              `<UNTRUSTED_DOCUMENT>\n${boundedSample}\n</UNTRUSTED_DOCUMENT>`,
          },
        ],
      },
    ],
    config: {
      temperature: 0,
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          summary: { type: Type.STRING },
          suggestedQuestions: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
        },
        required: ['summary', 'suggestedQuestions'],
      },
    },
  });

  const parsed = JSON.parse(res.text ?? '{}') as Partial<DocumentSummary>;
  return {
    summary: typeof parsed.summary === 'string' ? parsed.summary : 'Summary unavailable.',
    suggestedQuestions: Array.isArray(parsed.suggestedQuestions)
      ? parsed.suggestedQuestions.slice(0, 3)
      : [],
  };
}
