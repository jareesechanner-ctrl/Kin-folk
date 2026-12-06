import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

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
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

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
