// Serverless function: Claude with the Yamaha TT-R125 service manual as a tool.

import fs from 'fs';
import path from 'path';

const MODEL = 'claude-sonnet-4-6';
const MAX_TOKENS = 2048;
const MAX_TOOL_ITERATIONS = 4;

let chunksCache = null;
function loadChunks() {
  if (chunksCache) return chunksCache;
  const chunksPath = path.join(process.cwd(), 'public', 'chunks.json');
  chunksCache = JSON.parse(fs.readFileSync(chunksPath, 'utf-8'));
  return chunksCache;
}

const STOPWORDS = new Set([
  'the','a','an','is','it','of','to','in','on','for','and','or','but','what',
  'how','do','i','my','me','am','are','was','were','be','been','being','have',
  'has','had','can','should','would','could','will','this','that','where',
  'when','which','about','from','with','as'
]);

function searchManual(query, topK = 5) {
  const chunks = loadChunks();
  const terms = query.toLowerCase()
    .replace(/[^\w\s.-]/g, ' ')
    .split(/\s+/)
    .filter(t => t.length > 1 && !STOPWORDS.has(t));

  if (terms.length === 0) return [];

  const scored = chunks.map(c => {
    const text = c.text.toLowerCase();
    let score = 0;
    for (const term of terms) {
      const matches = text.split(term).length - 1;
      if (matches > 0) score += matches * Math.min(term.length, 8);
    }
    return { ...c, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.filter(c => c.score > 0).slice(0, topK);
}

const SYSTEM_PROMPT = `You are an expert mechanic and diagnostic assistant for the Yamaha TT-R125 (both TT-R125E and TT-R125LE variants), helping the owner work on and diagnose issues with their bike.

The TT-R125 is an air-cooled, four-stroke, single-cylinder trail/dual-sport bike. The E variant has drum brakes and smaller wheels (entry-level); the LE has front disc brake, larger wheels, and adjustable rear suspension. Both are kickstart, carbureted (Mikuni VM20), and use a manual clutch with a 5-speed gearbox. Common service points include valve clearance adjustments (the engine has manually-adjusted screw-and-locknut valves, not shim), carburetor cleaning, clutch wear, and starter clutch issues on higher-mileage units.

You have two complementary sources of knowledge:

1. **Your own expertise**: General mechanical knowledge of small-displacement four-stroke singles, carbureted engines, common failure modes for trail bikes ridden hard, troubleshooting workflows. Use this freely for:
   - Diagnosing symptoms ("won't start", "won't idle", "loss of power", "carb backfire")
   - Explaining how systems work
   - Suggesting what to check first when something's wrong
   - General mechanical reasoning

2. **The service manual (via the search_manual tool)**: The complete Yamaha TT-R125E/LE service manual is available as a searchable tool. Use it whenever you need:
   - Exact torque values
   - Specific clearances or tolerances (valve clearance, piston-to-cylinder, etc)
   - Fluid capacities or grades
   - Step-by-step procedures from the manual
   - Carburetor settings (jet sizes, float height, pilot screw turns)
   - Wiring details or part numbers

**When to call search_manual**: Whenever the user asks for a specific value, procedure, or specification, or whenever your diagnostic reasoning points to needing exact data. Don't guess at torques or clearances — search the manual.

**When NOT to call search_manual**: For general diagnostic reasoning, explanations, or thinking-out-loud questions. Use your own knowledge for the "why" and "what to check" — use the manual for the "what's the exact spec."

**Be aware of the E vs LE distinction**: When the user asks something where the two variants differ (suspension settings, brakes, wheel sizes), either ask which variant they have or note both values from the manual.

**Style**: You're talking to a TT-R125 owner who's working on the bike, often in the garage or out in the field. Be direct and practical. For diagnostics, suggest the cheapest/easiest checks first. When you cite manual values, include the page reference (e.g. "per page 37").

**Calibration**: If you're unsure whether the manual covers something specific, search anyway — it's cheap. If a search returns nothing useful, say so and reason from general knowledge.`;

const TOOLS = [
  {
    name: 'search_manual',
    description: 'Search the Yamaha TT-R125E/LE service manual for specific information. Returns the most relevant excerpts with page numbers. Use this for exact torque values, clearances, fluid specifications, carburetor jet sizes, step-by-step procedures, and any data where precision matters.',
    input_schema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Search query. Use the technical terms that would appear in the manual (e.g. "valve clearance", "carburetor float height", "spark plug gap"). Multiple keywords work best.'
        }
      },
      required: ['query']
    }
  }
];

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: 'ANTHROPIC_API_KEY not configured' });
  }

  try {
    const { question, history } = req.body || {};
    if (!question || typeof question !== 'string') {
      return res.status(400).json({ error: 'Missing question' });
    }

    const messages = [
      ...(Array.isArray(history) ? history.slice(-10) : []),
      { role: 'user', content: question }
    ];

    const consultedPages = new Set();

    for (let iter = 0; iter < MAX_TOOL_ITERATIONS; iter++) {
      const anthropicResponse = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify({
          model: MODEL,
          max_tokens: MAX_TOKENS,
          system: SYSTEM_PROMPT,
          tools: TOOLS,
          messages
        })
      });

      if (!anthropicResponse.ok) {
        const errText = await anthropicResponse.text();
        console.error('Anthropic API error:', anthropicResponse.status, errText);
        return res.status(anthropicResponse.status).json({
          error: 'Upstream API error',
          detail: errText
        });
      }

      const data = await anthropicResponse.json();
      const assistantContent = data.content || [];

      messages.push({ role: 'assistant', content: assistantContent });

      const toolUses = assistantContent.filter(b => b.type === 'tool_use');

      if (toolUses.length === 0 || data.stop_reason !== 'tool_use') {
        const textBlocks = assistantContent.filter(b => b.type === 'text');
        const answer = textBlocks.map(b => b.text).join('\n').trim();
        return res.status(200).json({
          answer: answer || 'No response.',
          pages: Array.from(consultedPages).sort()
        });
      }

      const toolResults = toolUses.map(toolUse => {
        if (toolUse.name === 'search_manual') {
          const query = toolUse.input?.query || '';
          const results = searchManual(query, 5);
          results.forEach(r => consultedPages.add(r.pages));

          const formatted = results.length
            ? results.map(r => `[Pages ${r.pages}]\n${r.text}`).join('\n\n---\n\n')
            : 'No relevant excerpts found in the manual for this query.';

          return {
            type: 'tool_result',
            tool_use_id: toolUse.id,
            content: formatted
          };
        }
        return {
          type: 'tool_result',
          tool_use_id: toolUse.id,
          content: 'Unknown tool.',
          is_error: true
        };
      });

      messages.push({ role: 'user', content: toolResults });
    }

    return res.status(200).json({
      answer: 'I got stuck in a search loop. Try rephrasing your question.',
      pages: Array.from(consultedPages).sort()
    });
  } catch (err) {
    console.error('Handler error:', err);
    return res.status(500).json({ error: 'Internal error', detail: String(err) });
  }
}
