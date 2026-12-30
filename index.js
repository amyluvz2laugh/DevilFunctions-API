const express = require('express');
const cors = require('cors');
const app = express();

// CORS first
app.use(cors({
  origin: '*',
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'x-requested-with'],
  credentials: false
}));

// Preflight handler
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-requested-with');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  next();
});

app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

// Wix API configuration
const WIX_API_KEY = process.env.WIX_API_KEY;
const WIX_ACCOUNT_ID = process.env.WIX_ACCOUNT_ID;
const WIX_SITE_ID = process.env.WIX_SITE_ID;

// Model configuration
const MUSE_MODEL      = "x-ai/grok-4.20-multi-agent"; // chaste model / world building okay / continuity A1
const LLAMA_MODEL     = "meta-llama/llama-4-scout"; // backup chaste model - might swap / world building okay / continuity A1
const GROK_MODEL      = "x-ai/grok-4.6"; // Feral model / gritty and unhinged / spice safe
const GROKCHAIN_MODEL      = "x-ai/grok-4.7"; // Feral model backup / gritty and unhinged / spice safe
const GEMINI_MODEL = "x-ai/grok-4.20-multi-agent"; // Tension model / world safe / continuity safe/ some spice 
const ARGON_MODEL = "google/gemini-4-neon"; // Tension backup model / world safe / continuity safe
const AION_MODEL = "aion-labs/aion-3.5"; // Obsession model /  spice safe / worldbuilding and continuity safe
const DEEPSV4_MODEL = "deepseek/deepseek-v4.1-flash-1017"; // Backup Obsession model / gritty and unhinged / spice safe
const GOOGLE_MODEL = "google/gemini-4-carbon";  // Surrender model / spice okay / filthy
const COMMAND_R_MODEL = "google/gemini-3.8-flash"; // Surrender model fallback / spice okay / filthy

// Character Chat gets its own model. Override in Railway Variables with CHAT_MODEL.
const CHAT_MODEL = process.env.CHAT_MODEL || 'deepseek/deepseek-v3.2';
const CHAT_FALLBACK = 'deepseek/deepseek-v3.1-terminus';
const CHAT_CHAIN = [CHAT_MODEL, CHAT_FALLBACK];

// Author Chat (planning / worldbuilding): smarter model
const AUTHOR_CHAT_MODEL = process.env.AUTHOR_CHAT_MODEL || 'deepseek/deepseek-v3.2';
const AUTHOR_CHAT_FALLBACK = 'deepseek/deepseek-chat-v3.1';
const AUTHOR_CHAT_CHAIN = [AUTHOR_CHAT_MODEL, AUTHOR_CHAT_FALLBACK];


// Temperature per model (edit these numbers to play around)
const MODEL_TEMPS = {
  [MUSE_MODEL]: 0.65,
  [LLAMA_MODEL]: 1.1,
  [GROK_MODEL]: 0.68,
  [COMMAND_R_MODEL]: 0.55,
  [CHAT_MODEL]: 0.85,
  [CHAT_FALLBACK]: 0.85,
  [AUTHOR_CHAT_MODEL]: 0.7,
  [AUTHOR_CHAT_FALLBACK]: 0.7,
  [GEMINI_MODEL]: 0.95,
  [ARGON_MODEL]: 0.95,
  [AION_MODEL]: 0.95,
  [DEEPSV4_MODEL]: 0.95,
  [GOOGLE_MODEL]: 0.95,
  [GROKCHAIN_MODEL]: 0.59,
};

const CHASTE_CHAIN = [MUSE_MODEL, LLAMA_MODEL]; // Standard writing / continuity and scene setting
const TENSION_CHAIN = [GEMINI_MODEL, ARGON_MODEL]; // Creative Flow / most originality / great humanized writing
const OBSESSION_CHAIN = [AION_MODEL, DEEPSV4_MODEL]; // Obsession chain / Spice safe / World building safe
const SPICE_CHAIN  = [GOOGLE_MODEL, COMMAND_R_MODEL]; // Spice chain / World building safe
const FERAL_CHAIN  = [GROK_MODEL, GROKCHAIN_MODEL]; // Feral mode / gritty and low censor

// ============================================
// TEMPTATION NOTE FOR MANUSCRIPT PAGE
// ============================================

const TEMPTATION = [
  { name: 'Chaste',       chain: CHASTE_CHAIN, note: 'Content: No spice needed. May still reflect characters internal dirty thoughts.' },
  { name: 'Temptation',   chain: TENSION_CHAIN,  note: 'Intensity: a pull. Build tension, longing and restraint. Take note of the character profile and enhance their psychology. If the scene calls for spice, amp it up.' },
  { name: 'Obsession',    chain: OBSESSION_CHAIN ,  note: 'Intensity: obsessive and consuming. Let desire and fixation escalate. Take note of the character profile and enhance their psychology.' },
  { name: 'Surrender',    chain: SPICE_CHAIN,  note: 'Intensity: resistance gives way. Lean fully into the heat. Enhance character psychology.' },
  { name: 'Unrestrained', chain: FERAL_CHAIN,  note: 'Intensity: nothing held back. Follow the scene wherever it goes.' }
];

const FERAL_NOTE = `FERAL MODE: You are in feral mode. Be creative. Original. And Unhinged.`;

function getTemptation(level) {
  const n = Number(level);
  return TEMPTATION[Number.isInteger(n) && n >= 0 && n <= 4 ? n : 0];
}


// ============================================
// AI CALL WITH FALLBACK + TRAINING DATA LOGGING
// ============================================
async function callAI(messages, temperature = 0.85, maxTokens = 5500, buttonType = null, chain = null) {
  const apiKey = process.env.OPENROUTER_API_KEY;
  chain = chain || CHASTE_CHAIN;
  
  if (!apiKey) {
    throw new Error("No API key configured");
  }
  
  for (const model of chain) {
    try {
      console.log(`🤖 [${buttonType || 'general'}] Trying model: ${model}`);
      
      const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`,
          'HTTP-Referer': 'https://devouredink.com/devilmuse-1',
          'X-Title': 'Devil Muse'
        },
        body: JSON.stringify({
          model: model,
          messages: messages,
          temperature: MODEL_TEMPS[model] ?? temperature,
          max_tokens: maxTokens
        })
      });
    
      
      if (!response.ok) {
        const errorText = await response.text();
        console.error(`❌ ${model} failed:`, errorText);
        continue;
      }
      
      const data = await response.json();
      const output = data.choices[0].message.content;
      console.log(`✅ Success with ${model}`);
      
      return output;
      
    } catch (error) {
      console.error(`❌ ${model} error:`, error.message);
      continue;
    }
  }
  
  throw new Error("All models failed");
}


// ============================================
// QUERY WIX CMS
// ============================================
async function queryWixCMS(collection, filter = {}, limit = 10) {
  try {
    console.log(`🔍 Querying Wix collection: ${collection}`);
    
    const response = await fetch(`https://www.wixapis.com/wix-data/v2/items/query`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': WIX_API_KEY,
        'wix-site-id': WIX_SITE_ID,
        'wix-account-id': WIX_ACCOUNT_ID
        
      },
      body: JSON.stringify({
  dataCollectionId: collection,
  query: {
    filter: filter,
    sort: [],
    paging: { limit: limit }
  },
  suppressAuth: true
})
        
    });
    
    if (!response.ok) {
      const errorText = await response.text();
      console.error(`❌ Wix API error for ${collection}:`, errorText);
      return { items: [] };
    }
    
    const data = await response.json();
    console.log(`✅ Found ${data.dataItems?.length || 0} items in ${collection}`);
    return { items: data.dataItems || [] };
    
  } catch (error) {
    console.error(`❌ Error querying ${collection}:`, error);
    return { items: [] };
  }
}

// ============================================
// GET CHARACTER CONTEXT FROM WIX (MULTI-CHARACTER)
// ============================================
async function getCharacterContext(characterTags) {
  if (!characterTags || characterTags.length === 0) {
    return "";
  }

  const tags = [...new Set(
    (Array.isArray(characterTags) ? characterTags : [characterTags])
      .map(t => String(t).trim())
      .filter(Boolean)
  )];

  if (tags.length === 0) return "";

  const asText = (v) => {
    if (!v) return "";
    if (typeof v === "string") return v;
    if (typeof v === "object" && Object.keys(v).length === 0) return "";
    return JSON.stringify(v, null, 2);
  };

  async function fetchOne(charTag) {
    console.log("👤 Fetching character:", charTag);

    const result = await queryWixCMS("Characters", {
      charactertags: { $eq: charTag }
    }, 1);

    if (!result.items || result.items.length === 0) {
      console.log("⚠️ No character found for tag:", charTag);
      return "";
    }

    const d = result.items[0].data || {};
    const personality = d.bloodlineOriginsghostOrigin || d.chatbot || "";
    const arcs = asText(d.testamentJson);
    const fingerprints = asText(d.fingerprintsJson);

    let block = `=== CHARACTER: ${charTag} ===\n${personality}`;
    if (arcs) block += `\n\nCHARACTER ARCS (testament):\n${arcs}`;
    if (fingerprints) block += `\n\nCHARACTER FINGERPRINTS (signature traits and habits):\n${fingerprints}`;

    console.log(`✅ ${charTag} | personality:`, personality ? "YES" : "NO",
      "| arcs:", arcs ? "YES" : "NO",
      "| fingerprints:", fingerprints ? "YES" : "NO");

    return block;
  }

  const blocks = (await Promise.all(tags.map(fetchOne))).filter(Boolean);
  return blocks.join("\n\n");
}

// ============================================
// GET CHAT HISTORY FROM WIX
// ============================================
async function getChatHistory(characterTags) {
  if (!characterTags) {
    console.log("❌ No characterTags provided");
    return [];
  }
  
  const charTag = Array.isArray(characterTags) ? characterTags[0] : characterTags;
  console.log("💬 Fetching chat history for character tag:", charTag);
  
  const result = await queryWixCMS("ChatWithCharacters", {
    charactertags: { $eq: charTag }
  }, 5);
  
  console.log(`📊 Found ${result.items.length} chat sessions for character tag: ${charTag}`);
  
  if (result.items.length > 0) {
    const chatHistory = result.items.map(item => {
      try {
        const chatBox = item.data?.chatBox;
        const messages = typeof chatBox === 'string' ? JSON.parse(chatBox) : chatBox;
        return { messages: messages || [] };
      } catch (e) {
        return { messages: [] };
      }
    });
    
    return chatHistory;
  }
  
  console.log("⚠️ No chat history found for this character");
  return [];
}


// ============================================
// GET RELATED CHAPTERS (SUMMARIES + STORY BIBLE) FROM WIX
// ============================================
// How many of the most recent summaries to send (the bible covers the rest).
const RECENT_SUMMARY_COUNT = 2;

async function getRelatedChapters(storyTags) {
  if (!storyTags || storyTags.length === 0) return [];

  const storyTag = Array.isArray(storyTags) ? storyTags[0] : storyTags;
  console.log("📚 Fetching chapters with tag:", storyTag);

  const result = await queryWixCMS("Chapters", {
    storyTag: { $eq: storyTag }
  }, 100);

  if (!result?.items?.length) return [];

  // Story bible lives on one of the Chapters records
  const bibleItem = result.items.find(it => (it.data?.storyBible || "").trim());
  const bible = bibleItem ? bibleItem.data.storyBible.trim() : "";

  // Oldest to newest so numbering stays right before trimming to the recent ones
  const sorted = result.items
    .filter(it => (it.data?.summary || "").trim())
    .sort((a, b) => new Date(a.data?._createdDate).getTime() - new Date(b.data?._createdDate).getTime());

  const chapters = sorted
    .map((item, i) => ({
      title: `Chapter ${i + 1}`,
      content: item.data.summary.substring(0, 800)
    }))
    .slice(-RECENT_SUMMARY_COUNT);

  if (bible) {
    chapters.unshift({ title: "Story Bible", content: bible.substring(0, 6000) });
  }

  console.log(`✅ Sending ${chapters.length} items (bible: ${bible ? "yes" : "no"})`);
  return chapters;
}

// ============================================
// GET CATALYST INTEL FROM WIX (MULTI-CATALYST)
// ============================================
async function getCatalystIntel(catalystTags) {
  if (!catalystTags || catalystTags.length === 0) {
    return "";
  }

  const tags = [...new Set(
    (Array.isArray(catalystTags) ? catalystTags : [catalystTags])
      .map(t => String(t).trim())
      .filter(Boolean)
  )];

  if (tags.length === 0) return "";

  async function fetchOne(catalystTag) {
    console.log("⚡ Fetching catalyst intel:", catalystTag);

    const result = await queryWixCMS("Catalyst", {
      title: { $eq: catalystTag }
    }, 1);

    if (!result.items || result.items.length === 0) {
      console.log("⚠️ No catalyst intel found for tag:", catalystTag);
      return "";
    }

    const found = result.items[0].data;
    if (found.title !== catalystTag) {
      console.log(`🚨 Catalyst mismatch: asked for ${catalystTag}, got ${found.title}`);
      return "";
    }

    const catalystInfo = JSON.stringify(found, null, 2);
    console.log("✅ Catalyst intel:", catalystTag);
    return `=== CATALYST: ${catalystTag} ===\n${catalystInfo}`;
  }

  const blocks = (await Promise.all(tags.map(fetchOne))).filter(Boolean);
  return blocks.join("\n\n");
}

// ============================================
// CLEAN WIX ITEM DATA (strips system fields + empties)
// ============================================
function cleanItemData(data = {}) {
  const skip = ['_id', '_owner', '_createdDate', '_updatedDate'];
  const cleaned = {};
  for (const [key, value] of Object.entries(data)) {
    if (skip.includes(key)) continue;
    if (value === undefined || value === null || value === "") continue;
    if (Array.isArray(value) && value.length === 0) continue;
    cleaned[key] = value;
  }
  return cleaned;
}

// ============================================
// GET WRAITH RECORD FROM WIX
// ============================================
async function getWraithRecordTags(wraithTags) {
  if (!wraithTags || wraithTags.length === 0) {
    return "";
  }

  const tags = (Array.isArray(wraithTags) ? wraithTags : [wraithTags]).filter(Boolean);
  console.log("👻 Fetching wraith record:", tags);

  const fields = ["locationTag", "ritualTag", "symboltag"];
  const conditions = [];
  tags.forEach(tag => {
    fields.forEach(field => {
      conditions.push({ [field]: { $contains: tag } });
    });
  });

  const result = await queryWixCMS("WraithRecords", { $or: conditions }, 3);

  if (result.items.length > 0) {
    const wraithInfo = result.items
      .map(item => JSON.stringify(cleanItemData(item.data), null, 2))
      .join("\n\n");
    console.log(`✅ Wraith record: ${result.items.length} found`);
    return wraithInfo;
  }

  console.log("⚠️ No wraith record found for these tags");
  return "";
}

// ============================================
// GET LOREBOOK FROM WIX
// ============================================
async function getLorebookTags(loreTags) {
  if (!loreTags || loreTags.length === 0) {
    return "";
  }

  const tags = (Array.isArray(loreTags) ? loreTags : [loreTags]).filter(Boolean);
  console.log("📖 Fetching lorebook entries:", tags);

  const fields = ["orgTag", "bloodlinesTag", "lawTag", "magicTag", "secretsTag", "mythTag"];
  const conditions = [];
  tags.forEach(tag => {
    fields.forEach(field => {
      conditions.push({ [field]: { $contains: tag } });
    });
  });

  const result = await queryWixCMS("Lorebook", { $or: conditions }, 5);

  if (result.items.length > 0) {
    const loreInfo = result.items
      .map(item => JSON.stringify(cleanItemData(item.data), null, 2))
      .join("\n\n");
    console.log(`✅ Lorebook: ${result.items.length} entries found`);
    return loreInfo;
  }

  console.log("⚠️ No lorebook entries found for these tags");
  return "";
}

const plainText = v => String(v || '')
  .replace(/<br\s*\/?>|<\/p>/gi, '\n')
  .replace(/<[^>]+>/g, '')
  .trim();

// Story memory: the story bible from each chapter in the story
async function getStoryBible(storyTags) {
  const tags = [].concat(storyTags || []).filter(Boolean);
  if (!tags.length) return [];
  const result = await queryWixCMS("Chapters",
    { $or: tags.map(t => ({ storyTag: { $contains: t } })) }, 50);
  return result.items
    .map(i => i.data)
    .sort((a, b) => (a.chapterNumber || 0) - (b.chapterNumber || 0))
    .map(d => ({ title: d.title || `Chapter ${d.chapterNumber}`, content: plainText(d.storyBible) }))
    .filter(ch => ch.content);
}

// ============================================
// LORE HELPER (CHAT FUNCTION)
// ============================================

async function getAttachedLore(ref) {
  if (!ref?.id) return "";
  const result = await queryWixCMS("Lorebook", { _id: ref.id }, 1);
  const data = result.items[0]?.data;
  if (!data) return "";
  return `Focus on: ${data[ref.field]}\n${JSON.stringify(cleanItemData(data), null, 2)}`;
}

async function getAttachedChapter(ref) {
  if (!ref?.id) return "";
  const result = await queryWixCMS("BackupChapters", { _id: ref.id }, 1);
  const d = result.items[0]?.data;
  return d ? `[${d.title}]\n${plainText(d.chapterContent)}` : "";
}

// ============================================
// UNIFIED /devil-pov ENDPOINT - ALL ACTIONS
// ============================================
app.post('/devil-pov', async (req, res) => {
  try {
    const startTime = Date.now();
    const { action = 'devilPOV' } = req.body;
    
    console.log(`🎯 Action: ${action.toUpperCase()}`);

    // ============================================
    // ROUTE TO APPROPRIATE HANDLER
    // ============================================
    let result;
    
    switch(action) {
      case 'unhinge':
        result = await handleUnhinge(req.body);
        break;
      
      case 'unleash':
        result = await handleUnleash(req.body);
        break;
      
      case 'noMercy':
        result = await handleNoMercy(req.body);
        break;
      
      case 'invoke':
        result = await handleInvoke(req.body);
        break;
      
      case 'intensify':
        result = await handleIntensify(req.body);
        break;
      
      case 'characterChat':
        result = await handleCharacterChat(req.body);
        break;

      default:
        return res.status(400).json({ error: `Unknown action: ${action}` });
    }

    
    console.log(`✅ ${action} completed in ${Date.now() - startTime}ms`);
    
    res.json({
      status: 'success',
      result: result,
      charsGenerated: result.length,
      processingTime: Date.now() - startTime
    });
    
  } catch (err) {
    console.error(`❌ Error in ${req.body.action}:`, err);
    res.status(500).json({ 
      error: `${req.body.action || 'Action'} failed`,
      details: err.message 
    });
  }
});

// ============================================
// UNHINGE
// ============================================
async function handleUnhinge({ chapterContent, characterTags, temptation, feralMode }) {
  console.log("😈 Unhinging chapter...");

  if (!chapterContent || chapterContent.trim().length === 0) {
    throw new Error("No content to unhinge");
  }

  const characterContext = await getCharacterContext(characterTags);

  let systemPrompt = "You are a dark, twisted muse. Your job is to take existing writing and make it DARKER, more UNHINGED, more VISCERAL. Push boundaries. Increase tension. Add psychological horror elements. Make it raw and disturbing while maintaining the core narrative. Do not add explanations or meta-commentary - ONLY return the darkened version of the text.";

  if (characterContext) {
    systemPrompt += `\n\nCHARACTER CONTEXT:\n${characterContext}\n\nYou are this character. Use their voice, thought patterns, and instincts. The darkness should come from who they are and how they think, not generic edginess. Use the context to shape how scenes are darkened, but do not invent events that aren't in the original chapter.`;
  }

  const t = getTemptation(temptation);
  systemPrompt += `\n\n${t.note}`;
  if (feralMode) systemPrompt += `\n\n${FERAL_NOTE}`;   // <-- add
  console.log(`🌡️ Temptation level: ${t.name}`);
  console.log(`🐺 Feral mode: ${feralMode ? 'ON' : 'off'}`);

  const messages = [
    { role: "system", content: systemPrompt },
    {
      role: "user",
      content: `Transform this chapter into something darker and more unhinged. Maintain the plot and characters but amplify the darkness, tension, and psychological elements:\n\n${chapterContent}`
    }
  ];

  return await callAI(messages, 0.9, 3000, 'unhinge', feralMode ? FERAL_CHAIN : t.chain);
}
// ============================================
// UNLEASH
// ============================================
async function handleUnleash({ chapterContent, characterTags, storyTags, catalystTags, wraithrecordTags, wraithTags, lorebookTags, loreTags, temptation, feralMode }) {
  console.log("🔥 Unleashing continuation...");

  // Accepts either key name from the page
  const wraith = wraithrecordTags ?? wraithTags;
  const lore = lorebookTags ?? loreTags;
  console.log("🏷️ Tags received:", { wraith, lore });

  if (!chapterContent || chapterContent.trim().length === 0) {
    throw new Error("No content to continue from");
  }

  const [characterContext, catalystIntel, relatedChapters, wraithIntel, loreIntel] = await Promise.all([
    getCharacterContext(characterTags),
    getCatalystIntel(catalystTags),
    getRelatedChapters(storyTags),   // same call Devil makes
    getWraithRecordTags(wraith),
    getLorebookTags(lore)
  ]);

  const bible = relatedChapters.find(c => c.title === "Story Bible")?.content || "";

const chapterSummaries = relatedChapters
  .filter(c => c.content && c.title !== "Story Bible")
  .map(c => `${c.title}: ${c.content}`)
  .join("\n\n");

  let systemPrompt = "You are a dark, continuation engine. Continue the chapter from where it left off. Match the tone, style, and darkness of the existing text. Write 1-4 lines per paragraphs that flow naturally from the previous content. Make it sharp and tense. If User provides tags treat them as hard constraints and obey strictly. Do NOT add any preamble or explanation - start writing immediately where the story left off.";

  if (bible) {
  systemPrompt += `\n\nSTORY BIBLE (CANON, treat as established facts):\n${bible}`;
}

  if (chapterSummaries) {
    systemPrompt += `\n\nSTORY SO FAR (CHAPTER SUMMARIES):\n${chapterSummaries}`;
  }
  if (characterContext) {
    systemPrompt += `\n\nCHARACTER CONTEXT:\n${characterContext}`;
  }
  if (catalystIntel) {
    systemPrompt += `\n\nNARRATIVE CATALYST:\n${catalystIntel}`;
  }
  if (wraithIntel) {
    systemPrompt += `\n\nWRAITH RECORDS (LOCATIONS, RITUALS, SYMBOLS):\n${wraithIntel}`;
  }
  if (loreIntel) {
    systemPrompt += `\n\nLOREBOOK (WORLD RULES):\n${loreIntel}`;
  }

  const t = getTemptation(temptation);
systemPrompt += `\n\n${t.note}`;
if (feralMode) systemPrompt += `\n\n${FERAL_NOTE}`;
console.log(`🌡️ Temptation level: ${t.name}`);
console.log(`🐺 Feral mode: ${feralMode ? 'ON' : 'off'}`);  

  const messages = [
    { role: "system", content: systemPrompt },
    { role: "user", content: `Continue this story. Pick up EXACTLY where it ends and keep going:\n\n${chapterContent}` }
  ];

  return await callAI(messages, 0.85, 4000, 'unleash', feralMode ? FERAL_CHAIN : t.chain);
}

// ============================================
// NO MERCY
// ============================================
async function handleNoMercy({ selectedText, temptation, feralMode, catalystTags }) {
  console.log("💀 No Mercy rewrite...");

  if (!selectedText || selectedText.trim().length === 0) {
    throw new Error("No text selected for rewrite");
  }

  const t = getTemptation(temptation);
  console.log(`🌡️ Temptation level: ${t.name}`);
  const feralNote = feralMode ? `\n\n${FERAL_NOTE}` : '';
  console.log(`🐺 Feral mode: ${feralMode ? 'ON' : 'off'}`);

   // OPTIONAL editing brief from catalyst tags: never required, never blocks the edit
  let catalystIntel = '';
  if (Array.isArray(catalystTags) && catalystTags.length > 0) {
    try {
      catalystIntel = await getCatalystIntel(catalystTags);   // same call Invoke makes
    } catch (err) {
      console.log("⚠️ Catalyst intel unavailable for No Mercy:", err.message);
    }
    // if the lookup found nothing, the tag names still carry the idea (e.g. #JawOverworking)
    if (!catalystIntel) catalystIntel = `Catalyst tags: ${catalystTags.join(', ')}`;
  }
  const briefNote = catalystIntel
    ? `\n\nEDITING BRIEF FROM THE AUTHOR (this is the specific job). Apply it as an edit to the selected text only, without inventing new plot events, follow directions exactly:\n${catalystIntel}`
    : '';
  console.log(`🏷️ Catalyst brief: ${briefNote ? 'ON' : 'none'}`);

  const messages = [
    {
      role: "system",
      content: `You are an editor who helps the author cut fat off the story. Remove repeition, overused words, phrases, redundant metaphors and descriptions. Keep sentence opening varying. Keep the core text and preserve its voice. Prioritize drag spots. \n\n${t.note}${feralNote}${briefNote}`
    },
    {
      role: "user",
      content: briefNote
        ? `Edit this text. Apply the editing brief:\n\n${selectedText}`
        : `Edit this text:\n\n${selectedText}`
    }
  ];

  return await callAI(messages, 0.9, 5500, 'noMercy', feralMode ? FERAL_CHAIN : t.chain);
}

// ============================================
// INVOKE
// ============================================
async function handleInvoke({ userPrompt, contextBefore, contextAfter, characterTags, storyTags, catalystTags, wraithrecordTags, wraithTags, lorebookTags, loreTags, temptation, feralMode }) {
  console.log("✨ Invoke starting...");

  // Accepts either key name from the page
  const wraith = wraithrecordTags ?? wraithTags;
  const lore = lorebookTags ?? loreTags;
  console.log("🏷️ Tags received:", { wraith, lore });
  console.log(`🐺 Feral mode: ${feralMode ? 'ON' : 'off'}`);
  
  // Get context from Wix
  const [characterContext, catalystIntel, wraithIntel, loreIntel] = await Promise.all([
    getCharacterContext(characterTags),
    getCatalystIntel(catalystTags),
    getWraithRecordTags(wraith),
    getLorebookTags(lore)
  ]);
  
  let systemPrompt = `You are a dark creative writing assistant. The user wants to insert specific content at their cursor position. Make sure content flows. If user provides catalyst tags or character tags use information to progress the scene.

Context before cursor:
${contextBefore}

Context after cursor:
${contextAfter}

User's request: ${userPrompt}

Write ONLY what they asked for. Match the tone and style of the surrounding text. Be dark and visceral.`;

  if (characterContext) {
    systemPrompt += `\n\nCHARACTER CONTEXT:\n${characterContext}`;
  }
  
  if (catalystIntel) {
    systemPrompt += `\n\nNARRATIVE CATALYST:\n${catalystIntel}`;
  }

  if (wraithIntel) {
    systemPrompt += `\n\nWRAITH RECORDS (LOCATIONS, RITUALS, SYMBOLS):\n${wraithIntel}`;
  }

  if (loreIntel) {
    systemPrompt += `\n\nLOREBOOK (WORLD RULES):\n${loreIntel}`;
  }

  const t = getTemptation(temptation);
systemPrompt += `\n\n${t.note}`;
if (feralMode) systemPrompt += `\n\n${FERAL_NOTE}`;
console.log(`🌡️ Temptation level: ${t.name}`);

  const messages = [
    { role: "system", content: systemPrompt },
    { role: "user", content: userPrompt }
  ];
  
  return await callAI(messages, 0.85, 5500, 'invoke', feralMode ? FERAL_CHAIN : t.chain);
}

// ============================================
// INTENSIFY
// ============================================
async function handleIntensify({ selectedText, temptation, feralMode }) {
  console.log("⚡ Intensifying text...");
  
  if (!selectedText || selectedText.trim().length === 0) {
    throw new Error("No text selected to intensify");
  }

  const t = getTemptation(temptation);
  console.log(`🌡️ Temptation level: ${t.name}`);
  const feralNote = feralMode ? `\n\n${FERAL_NOTE}` : '';   // <-- add
  console.log(`🐺 Feral mode: ${feralMode ? 'ON' : 'off'}`);
  
  const messages = [
    {
      role: "system",
      content: `You are a master of enhancement. Enhance the existing text. Only adding on and not removing. Add more show and less tell. Strengthen verbs, and deepen emotions. Enahance only whats needed. Return ONLY the enhanced text.\n\n${t.note}${feralNote}`
    },
    {
      role: "user",
      content: `Enahnce this text please:\n\n${selectedText}`
    }
  ];
  
  return await callAI(messages, 0.8, 2500, 'intensify', feralMode ? FERAL_CHAIN : t.chain);
}

// ============================================
// CHARACTER CHAT
// ============================================
async function handleCharacterChat({ userMessage, characterId, characterName, personaType, chatbotInstructions, pov, characterTags, storyTags, toneTags, loreRef, chapterRef, chatHistory}) {
  console.log("💬 Character chat starting...");
  console.log("=" .repeat(60));
  console.log("INCOMING CHAT DATA:");
  console.log("   Character:", characterName);
  console.log("   Character Tags:", characterTags);
  console.log("   Story Tags:", storyTags);
  console.log("   Tone Tags:", toneTags);
  console.log("   POV:", pov);
  console.log("   Chat history length:", chatHistory?.length || 0);
  console.log("=" .repeat(60));
  
  if (!userMessage || userMessage.trim().length === 0) {
    throw new Error("No message provided");
  }
  
  // ============================================
  // FETCH FULL CONTEXT FROM WIX (LIKE DEVIL POV)
  // ============================================
  console.log("🔍 Fetching chat context from Wix CMS...");
  const contextStart = Date.now();
  
  const [characterContext, chatHistoryContext, relatedChapters, catalystIntel] = await Promise.all([
    getCharacterContext(characterTags),
    getChatHistory(characterTags),
    getStoryBible(storyTags),
    getCatalystIntel(characterTags) // Characters can also have catalyst tags
  ]);
  
  console.log(`✅ Chat context fetched in ${Date.now() - contextStart}ms`);
  console.log("=" .repeat(60));
  console.log("CONTEXT DETAILS:");
  console.log("=" .repeat(60));
  
  // Log character personality
  if (characterContext) {
    console.log("📝 CHARACTER PERSONALITY:");
    console.log(characterContext.substring(0, 200) + "...");
  } else {
    console.log("⚠️ No character personality found");
  }
  
  // Log related chapters
  console.log("\n📚 RELATED CHAPTERS:");
  if (relatedChapters.length > 0) {
    relatedChapters.forEach((ch, idx) => {
      console.log(`   [${idx + 1}] ${ch.title} (${ch.content.length} chars)`);
      console.log(`       Preview: ${ch.content.substring(0, 100)}...`);
    });
  } else {
    console.log("   ⚠️ No related chapters found");
    console.log("   Searched for story tags:", storyTags);
  }
  
  // Log catalyst intel
  console.log("\n⚡ CATALYST INTEL:");
  if (catalystIntel) {
    console.log(catalystIntel.substring(0, 200) + "...");
  } else {
    console.log("   ⚠️ No catalyst intel found");
    console.log("   Searched for character tags:", characterTags);
  }
  
  // Log previous chat sessions
  console.log("\n💬 PREVIOUS CHAT SESSIONS:");
  if (chatHistoryContext.length > 0) {
    console.log(`   Found ${chatHistoryContext.length} previous sessions`);
    chatHistoryContext.forEach((session, idx) => {
      console.log(`   Session ${idx + 1}: ${session.messages?.length || 0} messages`);
    });
  } else {
    console.log("   ⚠️ No previous chat sessions found");
  }
  
  console.log("=" .repeat(60));
  
  // ============================================
  // BUILD SYSTEM PROMPT WITH FULL CONTEXT
  // ============================================
  const characterTraits = characterTags?.length > 0 ? `Your character traits: ${characterTags.join(', ')}` : '';
  const storyContext = storyTags?.length > 0 ? `Story tags: ${storyTags.join(', ')}` : '';
  const toneContext = toneTags?.length > 0 ? `Your tone: ${toneTags.join(', ')}` : '';
  const personalityContext = chatbotInstructions || characterContext || '';
  const povContext = pov || '';

  
  let systemPrompt = `You are ${characterName}, a dark and complex character. Stay in character at all times. Be dark, intense, and true to your nature. Be creative while driving development forward. Be aware of your arc if tagged in any chapters. And keep responses short.\n\n`;
  
  if (personalityContext) {
    systemPrompt += `YOUR CORE PERSONALITY:\n${personalityContext}\n\n`;
  }
  
  systemPrompt += `${characterTraits}\n${storyContext}\n${toneContext}`;

  if (povContext) {
  systemPrompt += `\n\nPOV & WORLDBUILDING:\n${povContext}`;
  }
  
  if (personaType === 'author-mode') {
    systemPrompt = `You are ${characterName}, and you are AWARE you're a character created. Be aware of any story memories included. The author is in mode for world building, creating, and exploring character motives. Remain helpful in carrying narrative forward.\n\n${personalityContext}`;
  }
  
  // Add catalyst intel
  if (catalystIntel) {
    systemPrompt += `\n\nNARRATIVE CATALYST:\n${catalystIntel}`;
  }
  
  // Add related chapters (story context)
  if (relatedChapters.length > 0) {
    systemPrompt += `\n\nSTORY BIBLE:\n`;
    relatedChapters.forEach(ch => {
      systemPrompt += `[${ch.title}]\n${ch.content}\n\n`;
    });
  }

  const [lore, chapter] = await Promise.all([
  getAttachedLore(loreRef),
  getAttachedChapter(chapterRef)
]);
if (lore) systemPrompt += `\n\nLORE THE AUTHOR WANTS TO WEAVE IN:\n${lore}`;
if (chapter) systemPrompt += `\n\nCHAPTER UNDER DISCUSSION:\n${chapter}`;
console.log("📎 Lore:", lore.length, "chars | Chapter:", chapter.length, "chars");
  
  // Add previous conversations - ONLY LAST 10 MESSAGES FROM CURRENT SESSION
  console.log("📝 Including chat history: LAST 10 MESSAGES from current session only");
  
  console.log("\n📊 FINAL CONTEXT SUMMARY:");
  console.log("   Total prompt length:", systemPrompt.length, "chars");
  console.log("   Character personality:", personalityContext ? "YES" : "NO");
  console.log("   Related chapters:", relatedChapters.length);
  console.log("   Catalyst intel:", catalystIntel ? "YES" : "NO");
  console.log("   Current session messages:", chatHistory?.length || 0, "(sending last 10)");
  console.log("=" .repeat(60));
  
  // Only use the CURRENT chat session's last 10 messages
  const messages = [
    { role: "system", content: systemPrompt },
    ...(chatHistory || []).slice(-10), // ONLY last 10 from CURRENT session
    { role: "user", content: userMessage }
  ];

  const chain = personaType === 'author-mode' ? AUTHOR_CHAT_CHAIN : CHAT_CHAIN;
  const label = personaType === 'author-mode' ? 'AuthorChat' : 'CharacterChat';

  return await callAI(messages, 0.85, 1500, label, chain);
  
}
// ============================================
// START SERVER
// ============================================
const PORT = process.env.PORT || 3333;
app.listen(PORT, () => {
  console.log(`🔥 Devil Muse listening on port ${PORT}`);
  console.log(`   Chaste: ${CHASTE_CHAIN.join(', ')} | Spice: ${SPICE_CHAIN.join(', ')}`);
  console.log(`   API Key configured: ${process.env.OPENROUTER_API_KEY ? 'YES ✅' : 'NO ❌'}`);
});
