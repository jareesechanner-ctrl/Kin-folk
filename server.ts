import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  const createAi = (apiKey: string) =>
    new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

  app.post('/api/chronicle', async (req, res) => {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      res.status(400).json({
        error: 'Gemini API key is not configured. Check Settings > Secrets or leave Gemini Chronicle enrichment off.',
      });
      return;
    }

    const { seasonLabel, summaryFacts, clanSnapshots } = req.body ?? {};
    if (!seasonLabel || !Array.isArray(summaryFacts)) {
      res.status(400).json({ error: 'Invalid chronicle payload.' });
      return;
    }

    try {
      const ai = createAi(apiKey);
      const prompt = [
        `Season: ${String(seasonLabel)}`,
        `Recorded facts:\n${summaryFacts.slice(0, 12).map((f: unknown) => `- ${String(f)}`).join('\n')}`,
        Array.isArray(clanSnapshots) && clanSnapshots.length > 0
          ? `Clan states:\n${clanSnapshots.slice(0, 8).map((c: unknown) => `- ${String(c)}`).join('\n')}`
          : '',
      ]
        .filter(Boolean)
        .join('\n\n');

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction:
            'You are the royal chronicler of a living isometric world of clans. Rewrite the provided seasonal simulation facts into 2-3 concise, evocative, slightly mythic sentences of historical chronicle prose. Stick strictly to the provided names, places, and facts without inventing new wars or characters.',
        },
      });

      const text = response.text?.trim();
      if (!text) {
        res.status(502).json({ error: 'Gemini returned an empty response.' });
        return;
      }

      res.json({ text });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to generate chronicle entry.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/social-interact', async (req, res) => {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      res.status(400).json({ error: 'Gemini API key not configured.' });
      return;
    }

    const { speaker, listener, contextTag, season, memories, actionGuardrails } = req.body ?? {};
    if (!speaker?.name || !listener?.name || !Array.isArray(actionGuardrails)) {
      res.status(400).json({ error: 'Invalid social interaction payload.' });
      return;
    }

    try {
      const ai = createAi(apiKey);
      const prompt = [
        `Season: ${String(season || 'Spring')} | Context: ${String(contextTag || 'meeting')}`,
        `Speaker: ${speaker.name} (${speaker.job}, Clan ${speaker.clanName}), traits=${(speaker.traits || []).join('/')}, hunger=${speaker.hunger}, moodlets=${(speaker.moodlets || []).join(', ') || 'none'}`,
        `Listener: ${listener.name} (${listener.job}, Clan ${listener.clanName}), friendship=${listener.friendship ?? 0}`,
        `Top Memories:\n${Array.isArray(memories) && memories.length ? memories.slice(0, 5).map((m: unknown) => `- ${String(m)}`).join('\n') : '- None yet'}`,
        `Allowed nextAction values: ${actionGuardrails.join(', ')}`,
      ].join('\n');

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction:
            'Generate an in-character medieval clan villager reaction as strict JSON. Keep dialogue under 15 words, moodlet 1-2 words, relationshipDelta integer between -10 and 10, and nextAction strictly from the allowed list.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              dialogue: {
                type: Type.STRING,
                description: 'One short, in-character line spoken aloud (max 15 words).',
              },
              relationshipDelta: {
                type: Type.INTEGER,
                description: 'Change in friendship score from -10 to +10.',
              },
              moodlet: {
                type: Type.STRING,
                description: 'A 1-2 word temporary emotion like Annoyed, Inspired, or Flattered.',
              },
              nextAction: {
                type: Type.STRING,
                description: 'One valid action chosen from the provided action guardrails.',
              },
            },
            required: ['dialogue', 'relationshipDelta', 'moodlet', 'nextAction'],
          },
        },
      });

      const raw = response.text?.trim();
      if (!raw) {
        res.status(502).json({ error: 'Empty social interaction response.' });
        return;
      }
      const parsed = JSON.parse(raw);
      res.json(parsed);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to generate social interaction.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/clan-reflection', async (req, res) => {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      res.status(400).json({ error: 'Gemini API key not configured.' });
      return;
    }

    const { clanName, leaderName, year, values, thinking, stockpile } = req.body ?? {};
    if (!clanName) {
      res.status(400).json({ error: 'Invalid clan reflection payload.' });
      return;
    }

    try {
      const ai = createAi(apiKey);
      const prompt = [
        `Clan ${clanName} led by ${leaderName || 'Chief'} reflecting on Year ${year}.`,
        `Values: ${values || 'Honour'}. Top goals: ${(thinking || []).join('; ')}.`,
        `Reserves: food=${stockpile?.food ?? 0}, wood=${stockpile?.wood ?? 0}, stone=${stockpile?.stone ?? 0}, iron=${stockpile?.iron ?? 0}.`,
      ].join('\n');

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction:
            'Write a 1-2 sentence annual clan reflection summarizing priorities and hardships for the chronicle.',
        },
      });

      const reflection = response.text?.trim();
      if (!reflection) {
        res.status(502).json({ error: 'Empty clan reflection response.' });
        return;
      }
      res.json({ reflection });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to generate clan reflection.';
      res.status(500).json({ error: message });
    }
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Kinsfolk server running at http://0.0.0.0:${PORT}`);
  });
}

startServer();
