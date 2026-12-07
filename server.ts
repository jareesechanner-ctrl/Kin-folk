import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';
import Anthropic from '@anthropic-ai/sdk';
import { jsonSchemaOutputFormat } from '@anthropic-ai/sdk/helpers/json-schema';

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

  // Event speech: one short in-character line for a birth, promotion, battle, discovery or famine (fast model)
  app.post('/api/event-speech', async (req, res) => {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      res.status(400).json({ error: 'Gemini API key not configured.' });
      return;
    }
    const { kind, speaker, title, description, fallbackLine } = req.body ?? {};
    const KINDS = ['birth', 'promotion', 'battle', 'discovery', 'famine'];
    if (!KINDS.includes(kind) || !speaker?.name || typeof title !== 'string') {
      res.status(400).json({ error: 'Invalid event speech payload.' });
      return;
    }
    try {
      const ai = createAi(apiKey);
      const prompt = [
        `Moment: ${kind} - ${title}`,
        `What happened: ${String(description ?? '').slice(0, 300)}`,
        `Speaker: ${speaker.name}, ${speaker.job} of clan ${speaker.clanName}, aged ${speaker.age}, traits ${(speaker.traits || []).join('/')}`,
        `A plain version of the line: ${String(fallbackLine ?? '')}`,
      ].join('\n');
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction:
            'You voice one villager in a medieval clan life sim. Write the single line they say aloud about this moment, in character, at most 14 words, using only names and facts given. Return strict JSON.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              line: { type: Type.STRING, description: 'The spoken line, at most 14 words, no quotation marks.' },
              tone: { type: Type.STRING, enum: ['positive', 'negative', 'neutral'] },
            },
            required: ['line', 'tone'],
          },
        },
      });
      const raw = response.text?.trim();
      if (!raw) {
        res.status(502).json({ error: 'Empty event speech response.' });
        return;
      }
      res.json(JSON.parse(raw));
    } catch (err: unknown) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to generate event speech.' });
    }
  });

  // Yearly leader reflection, written by Claude with a strict JSON schema. The client keeps its offline
  // reflection whenever this fails (no credentials, refusal, or a schema mismatch).
  const REFLECTION_SCHEMA = {
    type: 'object',
    properties: {
      reflection: { type: 'string', description: 'Two sentences at most, in the leader\'s voice, under 60 words.' },
      priority: { type: 'string', enum: ['food', 'defence', 'growth', 'faith', 'trade', 'war', 'knowledge'] },
      mood: { type: 'string', enum: ['hopeful', 'grim', 'proud', 'wary'] },
    },
    required: ['reflection', 'priority', 'mood'],
    additionalProperties: false,
  } as const;
  let claude: Anthropic | null = null;

  app.post('/api/clan-reflection', async (req, res) => {
    const { clanName, leaderName, year, values, temperament, era, population, atWar, relics, stockpile, recentEvents, offline } = req.body ?? {};
    if (!clanName || typeof year !== 'number') {
      res.status(400).json({ error: 'Invalid clan reflection payload.' });
      return;
    }
    try {
      claude ??= new Anthropic(); // ANTHROPIC_API_KEY, or credentials from `ant auth login`
      const prompt = [
        `Clan ${clanName}, led by ${leaderName || 'its chief'}, looking back on Year ${year}.`,
        `Era ${era ?? 1}; ${population ?? '?'} people; values ${values || 'Honour'}; ${atWar ? 'at war' : 'at peace'}.`,
        `Temperament (0-100): ${JSON.stringify(temperament ?? {})}.`,
        `Stores: ${JSON.stringify(stockpile ?? {})}.`,
        relics?.length ? `Relics held: ${relics.join(', ')}.` : '',
        `This year's events:\n${Array.isArray(recentEvents) ? recentEvents.slice(0, 10).map((e: unknown) => `- ${String(e)}`).join('\n') : '- none recorded'}`,
        offline ? `The plain version: ${offline.reflection} (priority ${offline.priority}, mood ${offline.mood})` : '',
      ].filter(Boolean).join('\n');
      const response = await claude.messages.parse({
        model: 'claude-opus-5-5',
        max_tokens: 1024,
        output_config: { effort: 'low', format: jsonSchemaOutputFormat(REFLECTION_SCHEMA) },
        system: 'You write the yearly reflection of a clan leader in a medieval life sim. Use only the facts given; invent no new people, wars or places. The priority and mood must follow from the facts.',
        messages: [{ role: 'user', content: prompt }],
      });
      if (response.stop_reason === 'refusal' || !response.parsed_output) {
        res.status(502).json({ error: 'No reflection returned.' });
        return;
      }
      res.json(response.parsed_output);
    } catch (err: unknown) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to generate clan reflection.' });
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
