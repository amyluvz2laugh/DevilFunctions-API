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

const { AsyncLocalStorage } = require('async_hooks');
const authorStore = new AsyncLocalStorage(); // holds { apiKey, models } for one request

// Models come from each author's saved slots. No house models here.
const MODEL_TEMPS = {}; // empty for now, until we update callAI

const TEMPTATION = [
  { name: 'Chaste',       temp: 0.65, note: 'Content: No spice needed. May still reflect characters internal dirty thoughts.' },
  { name: 'Temptation',   temp: 0.95, note: 'Intensity: a pull. Build tension, longing and restraint. Take note of the character profile and enhance their psychology. If the scene calls for spice, amp it up.' },
  { name: 'Obsession',    temp: 0.95, note: 'Intensity: obsessive and consuming. Let desire and fixation escalate. Take note of the character profile and enhance their psychology.' },
  { name: 'Surrender',    temp: 0.95, note: 'Intensity: resistance gives way. Lean fully into the heat. Enhance character psychology.' },
  { name: 'Unrestrained', temp: 0.68, note: 'Intensity: nothing held back. Follow the scene wherever it goes.' }
];

function buildChain(models, primary, backup) {
  const chain = [models[primary], models[backup]].filter(Boolean);
  if (!chain.length) throw new Error('No model saved for this slot. Add one in My Models.');
  let saved = {};
  try { saved = JSON.parse(models.modelSettings || '{}')[primary] || {}; } catch (e) {}
  const read = (v, min, max) =>
    v === '' || v == null || isNaN(v) ? undefined : Math.min(max, Math.max(min, Number(v)));
  chain.settings = { temp: read(saved.temp, 0, 2), tokens: read(saved.tokens, 100, 32000) };
  return chain;
}

function getTemptation(level, models) {
  const n = Number(level);
  const i = Number.isInteger(n) && n >= 0 && n <= 4 ? n : 0;
  return { ...TEMPTATION[i], chain: buildChain(models, `model${i + 1}`, `backup${i + 1}`) };
}

function getChatChain(personaType, models) {
  return personaType === 'author-mode'
    ? buildChain(models, 'authorMode1', 'authorBackup1')
    : buildChain(models, 'chat1', 'chatBackup1');
}



// ============================================
// AI CALL WITH FALLBACK 
// ============================================
async function callAI(messages, temperature = 0.85, maxTokens = 5500, buttonType = null, chain = null) {
  const { apiKey, models = {} } = authorStore.getStore() || {};
  if (!apiKey) throw new Error("Add your OpenRouter API key in My Models");

  // Buttons with no chain of their own use the author's slot 1
  chain = chain || buildChain(models, 'model1', 'backup1');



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
          model,
          messages,
          temperature: chain.settings?.temp ?? temperature,
          max_tokens: chain.settings?.tokens ?? maxTokens
        })
      });

      if (!response.ok) {
        console.error(`❌ ${model} failed with status ${response.status}`);
        continue;
      }

      const data = await response.json();
      const output = data.choices[0].message.content;
      console.log(`✅ Success with ${model}`);
      return output;

    } catch (error) {
      console.error(`❌ ${model} error:`, error.message);
    }
  }

  throw new Error("Both models failed. Check your model names, API key and OpenRouter credits.");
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
// MEMBERS TOKENS
// ============================================

const crypto = require('crypto'); // using import? import crypto from 'crypto';

function memberFromToken(token) {
  const secret = process.env.AUTHOR_TOKEN_SECRET;
  const [payload, sig] = String(token || '').split('.');
  if (!secret || !payload || !sig) return null;
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  if (sig.length !== expected.length ||
      !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  const { m, exp } = JSON.parse(Buffer.from(payload, 'base64url').toString());
  return exp > Date.now() ? m : null;
}

async function loadAuthor(req, res, next) {
  try {
    const memberId = memberFromToken(req.body?.authorToken);
    delete req.body.authorToken;
    if (!memberId) {
      return res.status(401).json({ status: 'error', error: 'Please refresh the page and log in again.' });
    }

    const mine = { _owner: { $eq: memberId } };
    const [members, keys] = await Promise.all([
      queryWixCMS('Members', mine, 1),
      queryWixCMS('AuthorKeys', mine, 1)
    ]);
    const models = members.items[0]?.data || {};
    const apiKey = String(keys.items[0]?.data?.api || '').trim();
    if (!apiKey) {
      return res.status(400).json({ status: 'error', error: 'Add your OpenRouter API key in My Models.' });
    }

    req.body.authorModels = models; // replaces anything the browser sent
    authorStore.run({ apiKey, models }, next);
  } catch (err) {
    console.error('loadAuthor failed:', err.message);
    res.status(500).json({ status: 'error', error: 'Could not load your settings.' });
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
app.post('/devil-pov', loadAuthor, async (req, res) => {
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
async function handleUnhinge({ chapterContent, characterTags, temptation, authorModels }) {
  console.log("😈 Unhinging chapter...");

  if (!chapterContent || chapterContent.trim().length === 0) {
    throw new Error("No content to unhinge");
  }

  const characterContext = await getCharacterContext(characterTags);

  let systemPrompt = "You are a dark, twisted muse. Your job is to take existing writing and make it DARKER, more UNHINGED, more VISCERAL. Push boundaries. Increase tension. Add psychological horror elements. Make it raw and disturbing while maintaining the core narrative. Do not add explanations or meta-commentary - ONLY return the darkened version of the text.";

  if (characterContext) {
    systemPrompt += `\n\nCHARACTER CONTEXT:\n${characterContext}\n\nYou are this character. Use their voice, thought patterns, and instincts. The darkness should come from who they are and how they think, not generic edginess. Use the context to shape how scenes are darkened, but do not invent events that aren't in the original chapter.`;
  }

  const t = getTemptation(temptation, authorModels);
  systemPrompt += `\n\n${t.note}`;
  console.log(`🌡️ Temptation level: ${t.name}`);

  const messages = [
    { role: "system", content: systemPrompt },
    {
      role: "user",
      content: `Transform this chapter into something darker and more unhinged. Maintain the plot and characters but amplify the darkness, tension, and psychological elements:\n\n${chapterContent}`
    }
  ];

  return await callAI(messages, t.temp, 3000, 'unhinge', t.chain);
}
// ============================================
// UNLEASH
// ============================================
async function handleUnleash({ chapterContent, characterTags, storyTags, catalystTags, wraithrecordTags, wraithTags, lorebookTags, loreTags, temptation, authorModels }) {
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

  const t = getTemptation(temptation, authorModels);
  systemPrompt += `\n\n${t.note}`;
  console.log(`🌡️ Temptation level: ${t.name}`);  

  const messages = [
    { role: "system", content: systemPrompt },
    { role: "user", content: `Continue this story. Pick up EXACTLY where it ends and keep going:\n\n${chapterContent}` }
  ];

  return await callAI(messages, t.temp, 3000, 'unleash', t.chain);
}

// ============================================
// NO MERCY
// ============================================
async function handleNoMercy({ selectedText, temptation, authorModels, catalystTags }) {
  console.log("💀 No Mercy rewrite...");

  if (!selectedText || selectedText.trim().length === 0) {
    throw new Error("No text selected for rewrite");
  }

  const t = getTemptation(temptation, authorModels);
  console.log(`🌡️ Temptation level: ${t.name}`);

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
      content: `You are an editor who helps the author cut fat off the story. Remove repeition, overused words, phrases, redundant metaphors and descriptions. Keep sentence opening varying. Keep the core text and preserve its voice. Prioritize drag spots. \n\n${t.note}${briefNote}`
    },
    {
      role: "user",
      content: briefNote
        ? `Edit this text. Apply the editing brief:\n\n${selectedText}`
        : `Edit this text:\n\n${selectedText}`
    }
  ];

  return await callAI(messages,  t.temp, 5500, 'noMercy', t.chain);
}

// ============================================
// INVOKE
// ============================================
async function handleInvoke({ userPrompt, contextBefore, contextAfter, characterTags, storyTags, catalystTags, wraithrecordTags, wraithTags, lorebookTags, loreTags, temptation, authorModels }) {
  console.log("✨ Invoke starting...");

  // Accepts either key name from the page
  const wraith = wraithrecordTags ?? wraithTags;
  const lore = lorebookTags ?? loreTags;
  console.log("🏷️ Tags received:", { wraith, lore });
  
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

const t = getTemptation(temptation, authorModels);
  systemPrompt += `\n\n${t.note}`;
  console.log(`🌡️ Temptation level: ${t.name}`);

  const messages = [
    { role: "system", content: systemPrompt },
    { role: "user", content: userPrompt }
  ];
  
  return await callAI(messages, t.temp, 5500, 'invoke', t.chain);
}

// ============================================
// INTENSIFY
// ============================================
async function handleIntensify({ selectedText, temptation, authorModels }) {
  console.log("⚡ Intensifying text...");
  
  if (!selectedText || selectedText.trim().length === 0) {
    throw new Error("No text selected to intensify");
  }

 const t = getTemptation(temptation, authorModels);
  console.log(`🌡️ Temptation level: ${t.name}`);
  
  const messages = [
    {
      role: "system",
      content: `You are a master of enhancement. Enhance the existing text. Only adding on and not removing. Add more show and less tell. Strengthen verbs, and deepen emotions. Enahance only whats needed. Return ONLY the enhanced text.\n\n${t.note}`
    },
    {
      role: "user",
      content: `Enahnce this text please:\n\n${selectedText}`
    }
  ];
  
  return await callAI(messages, t.chain, 2500, 'intensify');
}

// ============================================
// CHARACTER CHAT
// ============================================
async function handleCharacterChat({ userMessage, characterId, characterName, personaType, chatbotInstructions, pov, characterTags, storyTags, toneTags, loreRef, chapterRef, chatHistory, authorModels}) {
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

  const chain = getChatChain(personaType, authorModels);
  const label = personaType === 'author-mode' ? 'AuthorChat' : 'CharacterChat';

  return await callAI(messages, personaType === 'author-mode' ? 0.7 : 0.85, 1500, label, chain);
  
}

// ============================================================
// DEVIL'S CONFESSIONAL - paste into the AUTHOR API index.js,
// right above app.listen(...). Uses your loadAuthor, queryWixCMS,
// getChatChain and callAI, and changes none of them.
// ============================================================
const LORE_TAG_FIELDS = {
  orgTag:        { kind: 'Organization', title: 'title' },
  bloodlinesTag: { kind: 'Bloodline',    title: 'bloodlinestitle' },
  lawTag:        { kind: 'Law',          title: 'lawtitle' },
  magicTag:      { kind: 'Magic system', title: 'magicTitle' },
  secretsTag:    { kind: 'Secret',       title: 'secretsTitle' },
  mythTag:       { kind: 'Myth',         title: 'mythTitle' }
};
const confessCut = (v, max) => String(v || '').slice(0, max);
const confessPlain = (v) => String(v || '')
  .replace(/<br\s*\/?>|<\/(p|div|li|h[1-6])>/gi, '\n').replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
  .replace(/\n{3,}/g, '\n\n').trim();

// Each Lorebook entry is its own row, so all the text on the row belongs to that entry.
// Tags, titles, images, links and ids are left out.
function loreText(row) {
  const skip = new Set([...Object.keys(LORE_TAG_FIELDS), ...Object.values(LORE_TAG_FIELDS).map(f => f.title)]);
  return Object.entries(row)
    .filter(([k, v]) => !k.startsWith('_') && !skip.has(k) && typeof v === 'string' &&
      !/^(wix:|https?:|[0-9a-f]{8}-[0-9a-f]{4}-)/i.test(v))
    .map(([, v]) => confessPlain(v)).filter(Boolean).join('\n');
}

// Both lookups are limited to the author's own entries, since tags can repeat between authors
async function confessLore(authorId, tags) {
  if (!tags.length) return [];
  const found = await queryWixCMS('Lorebook', {
    _owner: { $eq: authorId },
    $or: Object.keys(LORE_TAG_FIELDS).map(f => ({ [f]: { $in: tags } }))
  }, 50);
  const entries = [];
  for (const item of found?.items || []) {
    const row = item.data || {};
    for (const [field, { kind, title }] of Object.entries(LORE_TAG_FIELDS)) {
      const tag = [].concat(row[field] || []).find(t => tags.includes(t));
      if (tag) entries.push({ tag, text: confessCut(`[${kind}: ${row[title] || tag}]\n${loreText(row)}`, 4000) });
    }
  }
  return entries;
}

async function confessStoryBible(authorId, storyTag) {
  if (!storyTag) return '';
  const mine = { _owner: { $eq: authorId } };
  const bibleIn = (res) => (res?.items || []).map(i => confessPlain(i.data?.storyBible)).find(Boolean) || '';
  const bible = bibleIn(await queryWixCMS('Chapters', { ...mine, storyTag: { $eq: storyTag } }, 50));
  if (bible) return bible;
  // the tag may only be on the story itself
  const story = (await queryWixCMS('Stories', { ...mine, storyTag: { $eq: storyTag } }, 1))?.items?.[0];
  const storyId = story?.data?._id || story?.id;
  return storyId ? bibleIn(await queryWixCMS('Chapters', { ...mine, story: { $eq: storyId } }, 50)) : '';
}

// Reads who is asking before loadAuthor removes the token
const confessAuthor = (req, res, next) => {
  try { req.authorId = memberFromToken(req.body?.authorToken); } catch (e) { req.authorId = null; }
  next();
};
// Wix only hands a pass to Monster authors. This is the second look, and it only turns someone
// away when their plan is known and is something else.
const confessMonster = async (req, res, next) => {
  try {
    let member = req.body.authorModels || {};
    if (!member.plan) {
      // loadAuthor looks the member up by _owner; some rows carry the member id as _id instead
      const byId = await queryWixCMS('Members', { _id: { $eq: req.authorId } }, 1);
      member = byId?.items?.[0]?.data || member;
      req.body.authorModels = member;
    }
    const plan = String(member.plan || '').toLowerCase();
    console.log(`🔑 Confessional: plan "${plan || 'not found'}", model ${member.chat1 || 'not set'}`);
    if (plan && !plan.includes('monster')) {
      return res.status(403).json({ success: false, error: `Your own API comes with the Monster plan. Yours reads "${plan}".` });
    }
    next();
  } catch (error) {
    console.error('❌ Confessional member lookup:', error.message);
    res.status(500).json({ success: false, error: 'Could not read your member profile.' });
  }
};
const confessGate = [express.json({ limit: '1mb' }), confessAuthor, loadAuthor, confessMonster];

app.post('/confessional', confessGate, async (req, res) => {
  try {
    const { userMessage, name, soulHunger, traits, prompt, memory, username, chatHistory, storyTag, loreTags, authorModels } = req.body;
    if (!userMessage || !String(userMessage).trim()) {
      return res.status(400).json({ success: false, error: 'No message provided' });
    }
    const tags = (Array.isArray(loreTags) ? loreTags : []).map(t => confessCut(t, 120)).filter(Boolean).slice(0, 8);
    const quiet = (label, empty) => (e) => { console.error(`❌ Confessional ${label}:`, e.message); return empty; };
    const [lore, bible] = await Promise.all([
      confessLore(req.authorId, tags).catch(quiet('lore', [])),
      confessStoryBible(req.authorId, confessCut(storyTag, 120)).catch(quiet('story bible', ''))
    ]);
    console.log(`📎 Confessional: ${lore.length}/${tags.length} lore, story bible ${bible.length} chars`);

    let system = `You are ${confessCut(name, 120)}, a dark and complex character. Stay in character at all times. Be dark, intense, and true to your nature. Be creative while driving the conversation forward. Write physical actions in (parentheses). Keep responses short. Everyone in this conversation is an adult.\n\n`;
    if (prompt) system += `YOUR CORE PERSONALITY:\n${confessCut(prompt, 20000)}\n\n`;
    if (soulHunger) system += `YOUR SOUL HUNGER (what drives you):\n${confessCut(soulHunger, 1000)}\n\n`;
    if (Array.isArray(traits) && traits.length) system += `YOUR VEIN TRAITS: ${confessCut(traits.join(', '), 1000)}\n\n`;
    if (username) system += `You are speaking with ${confessCut(username, 60)}.\n\n`;
    if (bible) system += `STORY BIBLE (the world you live in, treat it as true):\n${confessCut(bible, 24000)}\n\n`;
    if (lore.length) system += `LORE YOU KNOW:\n${lore.map(l => l.text).join('\n\n')}\n\n`;
    if (memory) system += `WHAT YOU REMEMBER OF EARLIER CONFESSIONS:\n${confessCut(memory, 4000)}\n`;

    const messages = [
      { role: 'system', content: system },
      ...confessHistory(chatHistory),
      { role: 'user', content: confessCut(userMessage, 6000) }
    ];
    // the author's own chat1 / chatBackup1
    const reply = String(await callAI(messages, 0.85, 1500, 'Confessional', getChatChain('character', authorModels)) || '').trim();
    if (!reply) throw new Error('Your model sent back an empty reply.');

    const foundLore = new Set(lore.map(l => l.tag));
    res.json({ success: true, reply, missing: [...tags.filter(t => !foundLore.has(t)), ...(storyTag && !bible ? [storyTag] : [])] });
  } catch (error) {
    console.error('❌ Confessional:', error.message);
    res.status(500).json({ success: false, error: error.message });
  }
});

const confessHistory = (list) => (Array.isArray(list) ? list : []).slice(-30).map(m => ({
  role: m.role === 'assistant' ? 'assistant' : 'user',
  content: confessCut(m.content, 6000)
}));

// Rolling memory, on the author's own model
app.post('/confessional/memory', confessGate, async (req, res) => {
  try {
    const { name, memory, chatHistory, authorModels } = req.body;
    const talk = confessHistory(chatHistory)
      .map(m => `${m.role === 'assistant' ? confessCut(name, 120) : 'Author'}: ${m.content}`).join('\n');
    const messages = [
      { role: 'system', content: 'You keep the running memory of a roleplay chat. Merge the old memory with the new messages into one plain summary under 250 words. Keep names, facts, promises, secrets, decisions and where the relationship stands. Drop small talk. Return only the summary.' },
      { role: 'user', content: `OLD MEMORY:\n${confessCut(memory, 4000) || 'None yet.'}\n\nNEW MESSAGES:\n${talk}` }
    ];
    const updated = String(await callAI(messages, 0.3, 600, 'ConfessionalMemory', getChatChain('character', authorModels)) || '').trim();
    if (!updated) throw new Error('Empty memory');
    res.json({ success: true, memory: updated });
  } catch (error) {
    console.error('❌ Confessional memory:', error.message);
    res.status(500).json({ success: false });
  }
});

// ============================================
// START SERVER
// ============================================
const PORT = process.env.PORT || 3333;
app.listen(PORT, () => {
  console.log(`🔥 Devil Muse listening on port ${PORT}`);
  console.log(`   Models and API keys: supplied by each author`);
});
